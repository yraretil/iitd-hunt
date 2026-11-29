import { randomUUID } from 'node:crypto'
import { WebSocket } from 'ws'
import type { ClientMessage, GameSettings, LatLng } from '@den/shared'
import type { Config } from '../src/config'
import { createServer, type ServerApp } from '../src/server'
import { MemoryStore } from '../src/store/memory'

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

export type TestServer = ServerApp & { store: MemoryStore }

/** Boots a server with compressed game time and a high default join limit. */
export async function startTestServer(overrides: Partial<Config> = {}): Promise<TestServer> {
  const store = new MemoryStore()
  const app = await createServer({
    store,
    config: {
      port: 0,
      host: '127.0.0.1',
      databaseUrl: null,
      tokenSecret: 'test-token-secret-0123456789abcdef0123456789abcdef',
      isProduction: false,
      logLevel: 'error',
      tickMs: 50,
      timeScale: 20,
      maxPayloadBytes: 16 * 1024,
      lobbyDisconnectGraceMs: 300,
      joinAttemptsPerMinute: 10_000,
      replayRetentionDays: 30,
      ...overrides,
    },
  })
  return app as TestServer
}

export type Frame = Record<string, any>

export type ViewSnapshot = Record<string, any> | null

/** A real WebSocket client that records every raw frame it receives. */
export class TestClient {
  readonly frames: Frame[] = []
  readonly raw: string[] = []
  view: ViewSnapshot = null
  token: string | null = null
  playerId: string | null = null
  deviceId: string | null = null

  private consumed = 0
  private closed = false
  private closeInfo: { code: number; reason: string } | null = null
  private closeWaiters: Array<(info: { code: number; reason: string }) => void> = []

  private constructor(
    readonly ws: WebSocket,
    readonly clock: { now(): number },
  ) {
    ws.on('message', (data) => {
      const text = Buffer.isBuffer(data) ? data.toString('utf8') : String(data)
      this.raw.push(text)
      let frame: Frame
      try {
        frame = JSON.parse(text) as Frame
      } catch {
        throw new Error(`server sent non-JSON frame: ${text.slice(0, 100)}`)
      }
      this.frames.push(frame)
      this.applyView(frame)
    })
    ws.on('close', (code, reason) => {
      this.closed = true
      this.closeInfo = { code, reason: reason.toString() }
      for (const waiter of this.closeWaiters) waiter(this.closeInfo)
      this.closeWaiters = []
    })
  }

  static async connect(
    app: Pick<ServerApp, 'url' | 'clock'>,
    headers?: Record<string, string>,
  ): Promise<TestClient> {
    const ws = new WebSocket(app.url, headers ? { headers } : undefined)
    const client = new TestClient(ws, app.clock)
    await new Promise<void>((resolve, reject) => {
      const onOpen = (): void => {
        ws.off('error', onError)
        resolve()
      }
      const onError = (err: Error): void => {
        ws.off('open', onOpen)
        reject(err)
      }
      ws.once('open', onOpen)
      ws.once('error', onError)
    })
    return client
  }

  private applyView(frame: Frame): void {
    if (frame.t === 'view' && frame.full && typeof frame.full === 'object') {
      this.view = { ...frame.full }
    } else if (frame.t === 'view_patch' && frame.patch && typeof frame.patch === 'object') {
      this.view = this.view ? { ...this.view, ...frame.patch } : { ...frame.patch }
    }
  }

  send(msg: ClientMessage | Record<string, unknown>): void {
    this.ws.send(JSON.stringify(msg))
  }

  sendRaw(text: string | Buffer, binary = false): void {
    this.ws.send(text, { binary })
  }

  /** Sends an already-authenticated hello. */
  async hello(deviceId: string, name: string, token?: string): Promise<Frame> {
    this.send({ t: 'hello', deviceId, ...(token ? { token } : {}), name })
    const welcome = await this.waitForType('welcome')
    this.deviceId = deviceId
    this.playerId = String(welcome.playerId)
    this.token = String(welcome.token)
    return welcome
  }

  async waitFor(
    predicate: (frame: Frame) => boolean,
    label = 'frame',
    timeoutMs = 10_000,
  ): Promise<Frame> {
    const start = Date.now()
    for (;;) {
      for (let i = this.consumed; i < this.frames.length; i++) {
        const frame = this.frames[i]
        if (frame && predicate(frame)) {
          this.consumed = i + 1
          return frame
        }
      }
      if (Date.now() - start > timeoutMs) {
        const tail = this.frames.slice(-5).map((f) => f.t).join(', ')
        throw new Error(`timed out waiting for ${label}; last frames: ${tail}`)
      }
      await sleep(5)
    }
  }

  waitForType(t: string, timeoutMs = 10_000): Promise<Frame> {
    return this.waitFor((frame) => frame.t === t, `message t=${t}`, timeoutMs)
  }

  waitForError(code: string, timeoutMs = 10_000): Promise<Frame> {
    return this.waitFor(
      (frame) => frame.t === 'error' && frame.code === code,
      `error ${code}`,
      timeoutMs,
    )
  }

  waitForNotice(type: string, timeoutMs = 10_000): Promise<Frame> {
    return this.waitFor(
      (frame) => frame.t === 'notice' && frame.notice?.type === type,
      `notice ${type}`,
      timeoutMs,
    )
  }

  waitForLobby(timeoutMs = 10_000): Promise<Frame> {
    return this.waitForType('lobby', timeoutMs)
  }

  /** Polls the reconstructed view; useful for phase/role transitions. */
  async waitForView(
    predicate: (view: Record<string, any>) => boolean,
    label = 'view state',
    timeoutMs = 15_000,
  ): Promise<Record<string, any>> {
    const start = Date.now()
    for (;;) {
      if (this.view && predicate(this.view)) return this.view
      if (Date.now() - start > timeoutMs) {
        const phase = this.view?.phase
        throw new Error(`timed out waiting for ${label}; phase=${String(phase)}`)
      }
      await sleep(5)
    }
  }

  async waitForClose(timeoutMs = 5_000): Promise<{ code: number; reason: string }> {
    if (this.closeInfo) return this.closeInfo
    if (this.closed) return { code: 1006, reason: '' }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('timed out waiting for socket close')),
        timeoutMs,
      )
      timer.unref?.()
      this.closeWaiters.push((info) => {
        clearTimeout(timer)
        resolve(info)
      })
    })
  }

  location(fix: Partial<LatLng> & { lat: number; lng: number; accuracy?: number }): void {
    this.send({
      t: 'location',
      fix: {
        lat: fix.lat,
        lng: fix.lng,
        accuracy: fix.accuracy ?? 5,
        ts: Math.round(this.clock.now()),
      },
    })
  }

  close(): void {
    try {
      this.ws.close()
    } catch {
      // already closed
    }
  }
}

export function deviceId(): string {
  return randomUUID()
}

export type Lobby = {
  id: string
  code: string
  name: string
  mode: GameSettings['mode']
  isPublic: boolean
  hostId: string
  players: Array<{ id: string; name: string; isHost: boolean; connected?: boolean }>
  maxPlayers: number
  settings: GameSettings
}

/** Connects, authenticates and creates a lobby. */
export async function createLobby(
  app: TestServer,
  opts: {
    deviceId?: string
    name: string
    isPublic?: boolean
    settings?: Record<string, unknown>
  },
): Promise<{ client: TestClient; lobby: Lobby }> {
  const client = await TestClient.connect(app)
  await client.hello(opts.deviceId ?? deviceId(), opts.name)
  client.send({ t: 'create_lobby', isPublic: opts.isPublic ?? false, ...(opts.settings ? { settings: opts.settings } : {}) })
  const frame = await client.waitForLobby()
  return { client, lobby: frame.lobby as Lobby }
}

/** Connects, authenticates and joins by lobby code. */
export async function joinLobby(
  app: TestServer,
  code: string,
  opts: { deviceId?: string; name: string },
): Promise<TestClient> {
  const client = await TestClient.connect(app)
  await client.hello(opts.deviceId ?? deviceId(), opts.name)
  client.send({ t: 'join_lobby', code })
  await client.waitForLobby()
  return client
}

/** Waits for the first view snapshot to arrive. */
export async function waitForView(client: TestClient): Promise<Record<string, any>> {
  await client.waitForType('view')
  return client.waitForView(() => true)
}

export const IIT: LatLng = { lat: 28.545, lng: 77.1926 }

export function offset(latM: number, lngM: number): LatLng {
  const metresPerDegLat = 111_320
  const metresPerDegLng = 111_320 * Math.cos((IIT.lat * Math.PI) / 180)
  return { lat: IIT.lat + latM / metresPerDegLat, lng: IIT.lng + lngM / metresPerDegLng }
}

export type Vec = { lat: number; lng: number }

/** Polls a predicate on the reconstructed view of every client. */
export async function waitForAll(
  clients: TestClient[],
  predicate: (view: Record<string, any>) => boolean,
  label: string,
  timeoutMs = 20_000,
): Promise<void> {
  const start = Date.now()
  for (;;) {
    if (clients.every((client) => client.view && predicate(client.view))) return
    if (Date.now() - start > timeoutMs) {
      const phases = clients.map((c) => String(c.view?.phase)).join(',')
      throw new Error(`timed out waiting for ${label}; phases=${phases}`)
    }
    await sleep(10)
  }
}

/**
 * Keeps sending location fixes for a set of clients. A silent client is a
 * cheat flag by design, so integration tests must behave like real apps during
 * compressed games.
 */
export class FixPump {
  private timer: NodeJS.Timeout | null = null
  private readonly entries = new Map<TestClient, () => LatLng>()

  constructor(private readonly intervalMs = 450) {}

  set(client: TestClient, position: LatLng | (() => LatLng)): void {
    this.entries.set(client, typeof position === 'function' ? position : () => position)
  }

  remove(client: TestClient): void {
    this.entries.delete(client)
  }

  start(): void {
    if (this.timer) return
    this.timer = setInterval(() => {
      for (const [client, position] of this.entries) {
        if (client.ws.readyState === 1) client.location(position())
      }
    }, this.intervalMs)
    this.timer.unref?.()
  }

  stop(): void {
    if (!this.timer) return
    clearInterval(this.timer)
    this.timer = null
  }
}
