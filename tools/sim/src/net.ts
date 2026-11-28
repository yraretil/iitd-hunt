import { WebSocket } from 'ws'
import type { RawData } from 'ws'
import type {
  Circle,
  ClientMessage,
  Fix,
  GameSettingsPatch,
  HostAction,
  Intent,
  LobbyView,
  Notice,
  PlayerId,
  PlayerView,
} from '@den/shared'

/** WebSocket URL normalisation: append the server's `/ws` upgrade path. */
export function normalizeServerUrl(raw: string): string {
  const url = new URL(raw)
  if (url.protocol === 'http:') url.protocol = 'ws:'
  if (url.protocol === 'https:') url.protocol = 'wss:'
  if (url.pathname === '' || url.pathname === '/') url.pathname = '/ws'
  return url.toString()
}

/** A frame the server may send, narrowed to the simulator's view type. */
type ServerFrame = {
  t: string
  playerId?: string
  token?: string
  lobby?: LobbyView
  full?: PlayerView
  patch?: Partial<PlayerView>
  notice?: Notice
  code?: string
  message?: string
}

/** Configuration for a bot connection. */
export interface BotClientOptions {
  url: string
  deviceId: string
  name: string
  /** Reconnect automatically after an unexpected close. Default true. */
  reconnect?: boolean
  /** Optional diagnostic sink. */
  log?: (line: string) => void
}

/**
 * A protocol-faithful bot client: one WebSocket, device identity + token,
 * lobby join/create, view/view_patch folding, notices and reconnects.
 *
 * It never reads server internals; everything the brain can know arrives in
 * `view` or `notices`.
 */
export class BotClient {
  readonly url: string
  readonly deviceId: string
  name: string

  playerId: PlayerId | null = null
  token: string | null = null
  lobby: LobbyView | null = null
  lobbyCode: string | null = null
  view: PlayerView | null = null
  readonly notices: Notice[] = []
  readonly errors: Array<{ code: string; message: string; at: number }> = []

  onView: ((view: PlayerView) => void) | null = null
  onNotice: ((notice: Notice) => void) | null = null
  onLobby: ((lobby: LobbyView) => void) | null = null

  private ws: WebSocket | null = null
  private readonly reconnectEnabled: boolean
  private readonly log: (line: string) => void
  private closing = false
  private connectedOnce = false
  private reconnectTimer: NodeJS.Timeout | null = null
  private reconnectAttempt = 0
  private welcomeWaiters: Array<{ resolve: () => void; reject: (err: Error) => void }> = []
  private createRequest: { settings: GameSettingsPatch | undefined; isPublic: boolean } | null = null
  private frameCount = 0

  /** Number of raw server frames handled. */
  get framesReceived(): number {
    return this.frameCount
  }

  constructor(options: BotClientOptions) {
    this.url = normalizeServerUrl(options.url)
    this.deviceId = options.deviceId
    this.name = options.name
    this.reconnectEnabled = options.reconnect ?? true
    this.log = options.log ?? (() => {})
  }

  /** Opens the socket and completes the hello handshake. */
  async connect(): Promise<void> {
    this.closing = false
    await this.openAndHello()
  }

  /** Creates a lobby; only the first bot in host mode calls this. */
  async createLobby(settings?: GameSettingsPatch, isPublic = false): Promise<LobbyView> {
    this.createRequest = { settings, isPublic }
    this.lobby = null
    this.send({ t: 'create_lobby', ...(settings ? { settings } : {}), isPublic })
    await this.waitFor(() => this.lobby !== null, 'lobby creation', 10_000)
    const lobby = this.requireLobby()
    this.lobbyCode = lobby.code
    return lobby
  }

  /** Joins a private lobby by code and waits for the lobby snapshot. */
  async joinLobby(code: string): Promise<LobbyView> {
    this.lobbyCode = code
    this.lobby = null
    this.send({ t: 'join_lobby', code })
    await this.waitFor(
      () => this.lobby !== null && this.lobby.code === code,
      `join lobby ${code}`,
      10_000,
    )
    return this.requireLobby()
  }

  /** Sends a location fix. */
  sendLocation(fix: Fix): void {
    this.send({ t: 'location', fix })
  }

  /** Sends a hider/denner intent. */
  sendIntent(intent: Intent): void {
    this.send({ t: 'intent', intent })
  }

  /** Sends a host moderation action. */
  sendHostAction(action: HostAction): void {
    this.send({ t: 'host', action })
  }

  /** Offers or withdraws a denner volunteer flag. */
  volunteer(value: boolean): void {
    this.send({ t: 'volunteer', value })
  }

  /** Asks the server to start the game (host only). */
  startGame(dennerIds?: PlayerId[]): void {
    this.send({ t: 'start_game', ...(dennerIds ? { dennerIds } : {}) })
  }

  /** Sets the circular play area (host only). */
  setPlayArea(circle: Circle): void {
    this.send({ t: 'set_play_area', circle })
  }

  /** Applies a settings patch (host only). */
  updateSettings(patch: GameSettingsPatch): void {
    this.send({ t: 'update_settings', patch })
  }

  /** Resolves once `predicate` holds, polling the current state. */
  async waitFor(predicate: () => boolean, label: string, timeoutMs = 15_000): Promise<void> {
    const started = Date.now()
    while (!predicate()) {
      if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting for ${label}`)
      if (this.closing) throw new Error(`closed while waiting for ${label}`)
      await sleep(20)
    }
  }

  /** Waits for a view phase, useful as a start-of-game barrier. */
  waitForPhase(phases: readonly PlayerView['phase'][], timeoutMs = 15_000): Promise<void> {
    return this.waitFor(
      () => this.view !== null && phases.includes(this.view.phase),
      `phase ${phases.join('|')}`,
      timeoutMs,
    )
  }

  /** Waits until a lobby snapshot satisfies `predicate`. */
  waitForLobby(predicate: (lobby: LobbyView) => boolean, label: string, timeoutMs = 15_000): Promise<void> {
    return this.waitFor(() => this.lobby !== null && predicate(this.lobby), label, timeoutMs)
  }

  /** Closes the socket and disables reconnects. */
  close(): void {
    this.closing = true
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    const ws = this.ws
    this.ws = null
    if (ws) {
      try {
        ws.close(1000, 'sim done')
      } catch {
        ws.terminate()
      }
    }
    for (const waiter of this.welcomeWaiters.splice(0)) {
      waiter.reject(new Error('client closed'))
    }
  }

  private requireLobby(): LobbyView {
    const lobby = this.lobby
    if (lobby === null) throw new Error('server did not send a lobby')
    return lobby
  }

  private send(message: ClientMessage): void {
    const ws = this.ws
    if (!ws || ws.readyState !== WebSocket.OPEN) return
    ws.send(JSON.stringify(message))
  }

  private async openAndHello(): Promise<void> {
    const ws = new WebSocket(this.url, { handshakeTimeout: 10_000 })
    this.ws = ws
    await new Promise<void>((resolve, reject) => {
      const onOpen = (): void => {
        cleanup()
        resolve()
      }
      const onError = (err: Error): void => {
        cleanup()
        reject(err)
      }
      const onClose = (): void => {
        cleanup()
        reject(new Error('socket closed before hello'))
      }
      const cleanup = (): void => {
        ws.off('open', onOpen)
        ws.off('error', onError)
        ws.off('close', onClose)
      }
      ws.once('open', onOpen)
      ws.once('error', onError)
      ws.once('close', onClose)
    })

    ws.on('message', (data: RawData) => this.handleFrame(data))
    ws.on('error', () => {
      // The close handler owns reconnect decisions; errors carry no safe text.
    })
    ws.on('close', () => this.handleClose(ws))
    ws.on('open', () => {
      this.reconnectAttempt = 0
    })

    this.send({
      t: 'hello',
      deviceId: this.deviceId,
      ...(this.token ? { token: this.token } : {}),
      name: this.name,
    })
    await this.waitForWelcome(12_000)
  }

  private waitForWelcome(timeoutMs: number): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.welcomeWaiters = this.welcomeWaiters.filter((entry) => entry.resolve !== wrappedResolve)
        reject(new Error('timed out waiting for welcome'))
      }, timeoutMs)
      timer.unref?.()
      const wrappedResolve = (): void => {
        clearTimeout(timer)
        resolve()
      }
      this.welcomeWaiters.push({ resolve: wrappedResolve, reject })
    })
  }

  private handleFrame(data: RawData): void {
    this.frameCount += 1
    let parsed: unknown
    try {
      parsed = JSON.parse(data.toString())
    } catch {
      this.log(`[${this.name}] dropped non-JSON frame`)
      return
    }
    if (!isRecord(parsed) || typeof parsed.t !== 'string') return
    const frame = parsed as unknown as ServerFrame
    switch (frame.t) {
      case 'welcome': {
        if (typeof frame.playerId === 'string') this.playerId = frame.playerId
        if (typeof frame.token === 'string') this.token = frame.token
        for (const waiter of this.welcomeWaiters.splice(0)) waiter.resolve()
        if (this.connectedOnce) this.rejoinAfterReconnect()
        this.connectedOnce = true
        return
      }
      case 'lobby': {
        if (frame.lobby) {
          this.lobby = frame.lobby
          this.lobbyCode = frame.lobby.code
          this.onLobby?.(frame.lobby)
        }
        return
      }
      case 'view': {
        if (frame.full) {
          this.view = frame.full
          this.onView?.(frame.full)
        }
        return
      }
      case 'view_patch': {
        if (frame.patch) {
          this.view = this.view ? { ...this.view, ...frame.patch } : (frame.patch as PlayerView)
          this.onView?.(this.view)
        }
        return
      }
      case 'notice': {
        if (frame.notice) {
          this.notices.push(frame.notice)
          if (this.notices.length > 2000) this.notices.shift()
          this.onNotice?.(frame.notice)
        }
        return
      }
      case 'error': {
        const code = typeof frame.code === 'string' ? frame.code : 'unknown'
        const message = typeof frame.message === 'string' ? frame.message : ''
        this.errors.push({ code, message, at: Date.now() })
        this.log(`[${this.name}] error ${code}: ${message}`)
        if (code === 'invalid_token') {
          this.token = null
          this.send({ t: 'hello', deviceId: this.deviceId, name: this.name })
        } else if (code === 'replaced' || code === 'kicked') {
          this.closing = true
        }
        return
      }
      default:
        return
    }
  }

  private rejoinAfterReconnect(): void {
    if (this.lobbyCode) {
      this.send({ t: 'join_lobby', code: this.lobbyCode })
    } else if (this.createRequest) {
      const { settings, isPublic } = this.createRequest
      this.send({ t: 'create_lobby', ...(settings ? { settings } : {}), isPublic })
    }
  }

  private handleClose(ws: WebSocket): void {
    if (this.ws !== ws) return
    this.ws = null
    for (const waiter of this.welcomeWaiters.splice(0)) {
      waiter.reject(new Error('socket closed'))
    }
    if (this.closing || !this.reconnectEnabled) return
    this.scheduleReconnect()
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer) return
    const delay = Math.min(5000, 500 * 2 ** this.reconnectAttempt)
    this.reconnectAttempt += 1
    this.log(`[${this.name}] reconnecting in ${delay} ms`)
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      void this.openAndHello().catch((err: unknown) => {
        this.log(`[${this.name}] reconnect failed: ${err instanceof Error ? err.message : String(err)}`)
        if (!this.closing) this.scheduleReconnect()
      })
    }, delay)
    this.reconnectTimer.unref?.()
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
