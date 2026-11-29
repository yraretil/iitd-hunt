import { create } from 'zustand'
import type { MyGameSummary, ReplayDoc } from '@den/shared'
import { isReplayDoc } from '@den/shared'

import { SERVER_URL } from '../constants/env'
import { useNetStore } from '../net/store'
import { useSession } from '../state/session'

/**
 * Replay/history transport.
 *
 * The live game socket (`src/net`) deliberately drops unknown frames, and its
 * parser does not understand `my_games`/`replay`, so this module owns a second,
 * minimal socket. Only one connection per player may exist on the server, so
 * acquiring this client pauses the live socket and releasing it reconnects the
 * live store. That trade is fine: history and replay are reached after a game
 * ends, where no live state is being missed.
 */

type Status = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'closed'

type ReplayClientState = {
  status: Status
  playerId: string | null
  myGames: MyGameSummary[] | null
  gamesLoading: boolean
  gamesError: string | null
  replay: ReplayDoc | null
  replayGameId: string | null
  replayLoading: boolean
  replayError: string | null
  listGames: () => void
  loadReplay: (gameId: string) => void
  retry: () => void
}

type RawMessage = Record<string, unknown> & { t: string }

const RECONNECT_BASE_MS = 700
const RECONNECT_MAX_MS = 12_000
const RELEASE_GRACE_MS = 350

let socket: WebSocket | null = null
let refs = 0
let attempts = 0
let reconnectTimer: ReturnType<typeof setTimeout> | null = null
let heartbeat: ReturnType<typeof setInterval> | null = null
let releaseTimer: ReturnType<typeof setTimeout> | null = null
let manuallyClosed = false
let wantedGames = false
let wantedReplay: string | null = null

function endpoint(): string {
  const base = SERVER_URL
  const match = /^(wss?:\/\/[^/]+)(\/.*)?$/i.exec(base)
  if (!match) return base
  const origin = match[1] ?? base
  const path = match[2]
  return `${origin}${!path || path === '/' ? '/ws' : path}`
}

function setStatus(status: Status): void {
  useReplayClient.setState({ status })
}

function stopHeartbeat(): void {
  if (heartbeat) {
    clearInterval(heartbeat)
    heartbeat = null
  }
}

function closeSocket(): void {
  manuallyClosed = true
  stopHeartbeat()
  if (reconnectTimer) {
    clearTimeout(reconnectTimer)
    reconnectTimer = null
  }
  const current = socket
  socket = null
  if (current) {
    current.onclose = null
    try {
      current.close()
    } catch {
      // already closed
    }
  }
  setStatus('closed')
}

function reconnectMainSocket(): void {
  const session = useSession.getState()
  if (!session.deviceId || !session.username) return
  useNetStore.getState().connect({
    deviceId: session.deviceId,
    name: session.username,
    token: session.token ?? undefined,
  })
}

function scheduleReconnect(): void {
  if (manuallyClosed || refs <= 0 || reconnectTimer) return
  const delay = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** attempts)
  attempts += 1
  setStatus('reconnecting')
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null
    connect()
  }, delay + Math.round(Math.random() * 250))
}

function send(payload: Record<string, unknown>): boolean {
  if (socket?.readyState !== WebSocket.OPEN) return false
  try {
    socket.send(JSON.stringify(payload))
    return true
  } catch {
    return false
  }
}

function requestGames(): void {
  wantedGames = true
  if (useReplayClient.getState().myGames === null) {
    useReplayClient.setState({ gamesLoading: true })
  }
  if (send({ t: 'list_my_games' })) wantedGames = false
}

function requestReplay(gameId: string): void {
  wantedReplay = gameId
  useReplayClient.setState({
    replayLoading: true,
    replayError: null,
    replayGameId: gameId,
  })
  if (send({ t: 'get_replay', gameId })) wantedReplay = null
}

function handleMessage(raw: RawMessage): void {
  const state = useReplayClient.getState()
  switch (raw.t) {
    case 'welcome': {
      const token = raw.token
      const playerId = raw.playerId
      if (typeof playerId === 'string') useReplayClient.setState({ playerId })
      if (typeof token === 'string') void useSession.getState().setToken(token)
      if (wantedGames || state.myGames === null) requestGames()
      if (wantedReplay) requestReplay(wantedReplay)
      break
    }
    case 'my_games': {
      const items = Array.isArray(raw.items) ? raw.items.filter(isGameSummary) : []
      useReplayClient.setState({
        myGames: items,
        gamesLoading: false,
        gamesError: null,
      })
      break
    }
    case 'replay': {
      const gameId = typeof raw.gameId === 'string' ? raw.gameId : null
      if (gameId !== null && state.replayGameId !== null && gameId !== state.replayGameId) break
      if (!isReplayDoc(raw.replay)) {
        useReplayClient.setState({
          replayLoading: false,
          replayError: 'This replay is from an unsupported version.',
        })
        break
      }
      useReplayClient.setState({
        replay: raw.replay,
        replayGameId: raw.replay.gameId,
        replayLoading: false,
        replayError: null,
      })
      break
    }
    case 'error': {
      const code = typeof raw.code === 'string' ? raw.code : 'error'
      const message = typeof raw.message === 'string' ? raw.message : 'Something went wrong.'
      if (code === 'invalid_token') {
        // The server restarted or rotated its secret. Drop the stale token and
        // re-hello silently; this is normal in dev and invisible to the player.
        void useSession.getState().clearToken()
        closeAnySocket()
        setStatus('reconnecting')
        setTimeout(connect, 150)
        break
      }
      if (code === 'replaced' || code === 'kicked') {
        useReplayClient.setState({
          replayLoading: false,
          gamesLoading: false,
          replayError: 'Another device took over this connection.',
          gamesError: 'Another device took over this connection.',
        })
        closeSocket()
        break
      }
      const friendly = friendlyError(code, message)
      if (state.replayLoading) {
        useReplayClient.setState({ replayLoading: false, replayError: friendly })
      } else {
        useReplayClient.setState({ gamesLoading: false, gamesError: friendly })
      }
      break
    }
    case 'pong':
      break
    default:
      break
  }
}

function isGameSummary(value: unknown): value is MyGameSummary {
  if (typeof value !== 'object' || value === null) return false
  const item = value as Partial<MyGameSummary>
  return (
    typeof item.gameId === 'string' &&
    (item.mode === 'hide_seek' || item.mode === 'manhunt') &&
    typeof item.endedAt === 'number' &&
    typeof item.myResult === 'string' &&
    Array.isArray(item.players)
  )
}

function friendlyError(code: string, fallback: string): string {
  switch (code) {
    case 'not_available':
      return 'This replay is still being prepared. Try again in a moment.'
    case 'forbidden':
      return 'This replay belongs to a game you did not play.'
    case 'rate_limited':
      return 'One moment — replay requests are rate limited.'
    case 'unauthenticated':
      return 'Sign in again to view past games.'
    case 'server_error':
      return 'The server could not load this replay.'
    default:
      return fallback
  }
}

function connect(): void {
  if (refs <= 0) return
  const session = useSession.getState()
  if (!session.deviceId || !session.username) {
    setStatus('closed')
    useReplayClient.setState({
      gamesLoading: false,
      replayLoading: false,
      gamesError: 'Set a name before viewing past games.',
    })
    return
  }
  closeAnySocket()
  manuallyClosed = false
  setStatus('connecting')
  let next: WebSocket
  try {
    next = new WebSocket(endpoint())
  } catch {
    scheduleReconnect()
    return
  }
  socket = next

  next.onopen = () => {
    attempts = 0
    setStatus('open')
    send({
      t: 'hello',
      deviceId: session.deviceId,
      name: session.username,
      ...(session.token ? { token: session.token } : {}),
    })
    stopHeartbeat()
    heartbeat = setInterval(() => send({ t: 'ping' }), 20_000)
  }

  next.onmessage = (event) => {
    if (typeof event.data !== 'string') return
    let parsed: unknown
    try {
      parsed = JSON.parse(event.data)
    } catch {
      return
    }
    if (typeof parsed !== 'object' || parsed === null) return
    const message = parsed as RawMessage
    if (typeof message.t === 'string') handleMessage(message)
  }

  next.onerror = () => {
    // onclose follows and owns the retry.
  }

  next.onclose = () => {
    stopHeartbeat()
    if (socket === next) socket = null
    if (manuallyClosed) return
    const state = useReplayClient.getState()
    if (state.replayLoading || state.gamesLoading) {
      useReplayClient.setState({
        replayLoading: false,
        gamesLoading: false,
        replayError: state.replayLoading ? 'Connection lost. Reconnecting…' : state.replayError,
        gamesError: state.gamesLoading ? 'Connection lost. Reconnecting…' : state.gamesError,
      })
    }
    scheduleReconnect()
  }
}

/** Closes the socket without touching the live store (used before reconnect). */
function closeAnySocket(): void {
  stopHeartbeat()
  const current = socket
  socket = null
  if (!current) return
  current.onclose = null
  try {
    current.close()
  } catch {
    // already closed
  }
}

export const useReplayClient = create<ReplayClientState>((set, get) => ({
  status: 'idle',
  playerId: null,
  myGames: null,
  gamesLoading: false,
  gamesError: null,
  replay: null,
  replayGameId: null,
  replayLoading: false,
  replayError: null,

  listGames: () => {
    set({ gamesError: null })
    requestGames()
  },

  loadReplay: (gameId) => {
    if (get().replayGameId !== gameId) {
      set({ replay: null })
    }
    requestReplay(gameId)
  },

  retry: () => {
    const state = get()
    if (state.replayGameId) requestReplay(state.replayGameId)
    else requestGames()
  },
}))

/**
 * Reference-counted acquire/release. A short grace period lets a history →
 * replay navigation keep the same socket instead of reconnecting twice.
 */
export function acquireReplayClient(): () => void {
  refs += 1
  if (releaseTimer) {
    clearTimeout(releaseTimer)
    releaseTimer = null
  }
  if (refs === 1) {
    wantedGames = false
    wantedReplay = null
    attempts = 0
    if (socket === null) {
      const net = useNetStore.getState()
      if (net.status !== 'closed' && net.status !== 'idle') {
        // Pause the live socket: the server allows one connection per player.
        net.disconnect()
      }
      connect()
    } else if (socket.readyState === WebSocket.OPEN) {
      setStatus('open')
    }
  }
  let released = false
  return () => {
    if (released) return
    released = true
    refs = Math.max(0, refs - 1)
    if (refs > 0) return
    if (releaseTimer) clearTimeout(releaseTimer)
    releaseTimer = setTimeout(() => {
      releaseTimer = null
      if (refs > 0) return
      closeSocket()
      wantedGames = false
      wantedReplay = null
      useReplayClient.setState({
        status: 'idle',
        gamesLoading: false,
        replayLoading: false,
        gamesError: null,
        replayError: null,
        // Do not keep a potentially large document resident after leaving.
        replay: null,
        replayGameId: null,
      })
      reconnectMainSocket()
    }, RELEASE_GRACE_MS)
  }
}
