import type { ClientMessage, ServerMessage } from '@den/shared'

import { SERVER_URL } from '../constants/env'
import { parseServerMessage } from './parse'
import type { ConnectionStatus, Notice, PlayerView } from './types'

type Credentials = {
  deviceId: string
  token?: string
  name: string
}

type Handlers = {
  onMessage: (message: ServerMessage<PlayerView, Notice>) => void
  onStatus: (status: ConnectionStatus, detail?: string) => void
}

const MAX_BACKOFF_MS = 15_000
const BASE_BACKOFF_MS = 800

/**
 * Small reconnecting WebSocket. It sends `hello` itself on every open, resets
 * the backoff on a successful connection, and never reconnects after an
 * explicit close. Inbound JSON is validated before it is handed to the store.
 */
export class DenSocket {
  private socket: WebSocket | null = null
  private credentials: Credentials | null = null
  private handlers: Handlers
  private attempts = 0
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private heartbeat: ReturnType<typeof setInterval> | null = null
  private manuallyClosed = false

  constructor(handlers: Handlers) {
    this.handlers = handlers
  }

  connect(credentials: Credentials): void {
    this.credentials = credentials
    this.manuallyClosed = false
    this.clearTimers()
    if (this.socket) {
      // Never leave two live sockets for one player: dispose the old one first.
      const previous = this.socket
      this.socket = null
      previous.onclose = null
      try {
        previous.close()
      } catch {
        // already closed
      }
    }
    this.open()
  }

  setCredentials(credentials: Credentials): void {
    this.credentials = credentials
  }

  setToken(token: string): void {
    if (this.credentials) this.credentials.token = token
  }

  /** Drop a rejected token so the next hello authenticates as a new device. */
  forgetToken(): void {
    if (this.credentials) this.credentials.token = undefined
  }

  /** Re-send hello on an already-open socket after clearing a bad token. */
  reauthenticate(): boolean {
    const credentials = this.credentials
    if (!credentials) return false
    return this.send({ t: 'hello', deviceId: credentials.deviceId, name: credentials.name })
  }

  close(): void {
    this.manuallyClosed = true
    this.clearTimers()
    this.attempts = 0
    this.socket?.close()
    this.socket = null
    this.handlers.onStatus('closed')
  }

  send(message: ClientMessage): boolean {
    if (this.socket?.readyState !== WebSocket.OPEN) return false
    try {
      this.socket.send(JSON.stringify(message))
      return true
    } catch {
      return false
    }
  }

  private open(): void {
    if (!this.credentials) return
    this.handlers.onStatus(this.attempts === 0 ? 'connecting' : 'reconnecting')
    let socket: WebSocket
    try {
      socket = new WebSocket(this.endpoint())
    } catch {
      this.scheduleReconnect('Could not open a socket')
      return
    }
    this.socket = socket

    socket.onopen = () => {
      if (__DEV__) console.log('[den] ws open')
      // Stay "connecting" until the server's welcome: anything sent before the
      // hello is authenticated is rejected as "send hello first".
      const credentials = this.credentials
      if (!credentials) return
      this.send({
        t: 'hello',
        deviceId: credentials.deviceId,
        name: credentials.name,
        ...(credentials.token ? { token: credentials.token } : {}),
      })
    }

    socket.onmessage = (event) => {
      if (typeof event.data !== 'string') return
      const parsed = parseServerMessage(event.data)
      if (!parsed) return
      if (parsed.t === 'welcome' && socket === this.socket) {
        this.attempts = 0
        this.handlers.onStatus('open')
        this.startHeartbeat()
      }
      this.handlers.onMessage(parsed)
    }

    socket.onerror = () => {
      // onclose follows and owns the retry.
    }

    socket.onclose = (event) => {
      if (__DEV__) console.log('[den] ws close', event.code, event.reason)
      this.stopHeartbeat()
      this.socket = null
      if (this.manuallyClosed) return
      if (event.code === 4003) {
        // Another live socket authenticated the same player; this one is
        // superseded. Reconnecting here would make the two kick each other.
        this.manuallyClosed = true
        this.handlers.onStatus('closed', 'Replaced by another connection')
        return
      }
      this.scheduleReconnect('Connection lost')
    }
  }

  private endpoint(): string {
    const configured = process.env.EXPO_PUBLIC_DEN_SERVER_URL?.trim()
    const base = configured || SERVER_URL
    const match = /^(wss?:\/\/[^/]+)(\/.*)?$/i.exec(base)
    if (!match) return base
    const origin = match[1] ?? base
    const path = match[2]
    // The server accepts upgrades on /ws; an env value may override the path.
    return `${origin}${!path || path === '/' ? '/ws' : path}`
  }

  private startHeartbeat(): void {
    this.stopHeartbeat()
    this.heartbeat = setInterval(() => {
      this.send({ t: 'ping' })
    }, 20_000)
  }

  private stopHeartbeat(): void {
    if (this.heartbeat) {
      clearInterval(this.heartbeat)
      this.heartbeat = null
    }
  }

  private scheduleReconnect(detail: string): void {
    if (this.manuallyClosed || this.reconnectTimer) return
    const delay = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** this.attempts)
    const jitter = Math.round(Math.random() * 300)
    this.attempts += 1
    this.handlers.onStatus('reconnecting', detail)
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      this.open()
    }, delay + jitter)
  }

  private clearTimers(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    this.stopHeartbeat()
  }
}
