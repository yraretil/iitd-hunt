import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { WebSocketServer, type WebSocket } from 'ws'
import { parseClientMessage } from '@den/shared'
import type { ClientMessage } from '@den/shared'
import { hashDeviceId, TokenService } from './auth'
import { Clock } from './clock'
import { loadConfig, type Config } from './config'
import { createConnection, type Connection } from './connection'
import { log, setLogLevel } from './log'
import { RoomManager } from './roommanager'
import { send, sendError } from './send'
import { createStore, type Store } from './store'

const AUTH_TIMEOUT_MS = 10_000
const HEARTBEAT_INTERVAL_MS = 30_000
const MAX_MALFORMED_MESSAGES = 8
const MAX_RATE_LIMIT_VIOLATIONS = 25
const WS_PATH = '/ws'

export type CreateServerOptions = {
  /** Overrides applied on top of `loadConfig()`. */
  config?: Partial<Config>
  /** Inject a store (tests pass `MemoryStore`); otherwise derived from config. */
  store?: Store
  /** Inject a clock (tests compress time). */
  clock?: Clock
}

export type ServerApp = {
  config: Config
  clock: Clock
  store: Store
  manager: RoomManager
  tokens: TokenService
  httpServer: ReturnType<typeof createHttpServer>
  wss: WebSocketServer
  port: number
  url: string
  close: () => Promise<void>
}

/**
 * Builds and starts the authoritative server: HTTP health endpoint, WebSocket
 * endpoint, identity, rooms and persistence.
 */
export async function createServer(options: CreateServerOptions = {}): Promise<ServerApp> {
  const config: Config = { ...loadConfig(), ...options.config }
  setLogLevel(config.logLevel)

  const clock = options.clock ?? new Clock(config.timeScale)
  const store = options.store ?? createStore(config.databaseUrl)
  await store.init()
  const tokens = new TokenService(config.tokenSecret)
  const manager = new RoomManager({ store, clock, config })

  const connections = new Set<Connection>()
  const byPlayer = new Map<string, Connection>()
  let draining = false

  const httpServer = createHttpServer((req: IncomingMessage, res: ServerResponse) => {
    const path = requestPath(req)
    if (path === '/healthz' && (req.method === 'GET' || req.method === 'HEAD')) {
      res.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      })
      res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ status: 'ok' }))
      return
    }
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('not found\n')
  })

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: config.maxPayloadBytes,
    perMessageDeflate: false,
    clientTracking: true,
  })

  httpServer.on('upgrade', (req, socket, head) => {
    if (draining || requestPath(req) !== WS_PATH) {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n')
      socket.destroy()
      return
    }
    // No browser client ships with DEN. Rejecting foreign browser Origins
    // closes the drive-by WebSocket surface (L6). React Native sends the
    // server's own http(s) origin by default, so same-host origins stay valid.
    if (!originAllowed(req, config.allowedOrigins)) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
      socket.destroy()
      return
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req)
    })
  })

  wss.on('connection', (socket: WebSocket, req: IncomingMessage) => {
    const ip = clientIp(req, config.trustProxy)
    const conn = createConnection(socket, ip, config.joinAttemptsPerMinute)
    connections.add(conn)

    conn.authTimer = setTimeout(() => {
      if (conn.playerId) return
      sendError(conn, 'hello_timeout', 'send hello to authenticate')
      socket.close(4001, 'hello timeout')
    }, AUTH_TIMEOUT_MS)
    conn.authTimer.unref?.()

    socket.on('pong', () => {
      conn.alive = true
    })

    socket.on('message', (data, isBinary) => {
      handleFrame(conn, data, isBinary).catch((err) => {
        log.error('unhandled message error', {
          playerId: conn.playerId,
          error: err instanceof Error ? err.name : typeof err,
        })
        sendError(conn, 'server_error', 'internal server error')
      })
    })

    socket.on('error', (err) => {
      // Expected during abrupt disconnects. Never log the message: it can echo
      // frame content.
      log.debug('socket error', {
        playerId: conn.playerId,
        error: err.name || 'Error',
      })
    })

    socket.on('close', () => {
      conn.closed = true
      if (conn.authTimer) {
        clearTimeout(conn.authTimer)
        conn.authTimer = null
      }
      if (conn.playerId && byPlayer.get(conn.playerId) === conn) {
        byPlayer.delete(conn.playerId)
      }
      manager.handleDisconnect(conn)
      connections.delete(conn)
    })
  })

  const heartbeat = setInterval(() => {
    for (const conn of connections) {
      if (!conn.alive) {
        conn.socket.terminate()
        continue
      }
      conn.alive = false
      try {
        conn.socket.ping()
      } catch {
        // socket is going away; the close handler cleans up
      }
    }
  }, HEARTBEAT_INTERVAL_MS)
  heartbeat.unref?.()

  // ---------------------------------------------------------------- messages

  async function handleFrame(conn: Connection, data: unknown, isBinary: boolean): Promise<void> {
    if (conn.closed) return
    if (!conn.messageBucket.take()) {
      conn.abuseCount++
      const now = Date.now()
      if (now - conn.lastRateLimitErrorAt >= 1000) {
        conn.lastRateLimitErrorAt = now
        sendError(conn, 'rate_limited', 'too many messages')
      }
      if (conn.abuseCount > MAX_RATE_LIMIT_VIOLATIONS) {
        conn.socket.close(4029, 'rate limit exceeded')
      }
      return
    }

    if (isBinary) {
      malformed(conn, 'binary frames are not supported')
      return
    }

    const text = frameText(data)
    if (text === null) {
      malformed(conn, 'unsupported frame type')
      return
    }

    let json: unknown
    try {
      json = JSON.parse(text)
    } catch {
      malformed(conn, 'frame is not valid JSON')
      return
    }

    const parsed = parseClientMessage(json)
    if (!parsed.ok) {
      malformed(conn, parsed.error)
      return
    }
    const msg = parsed.msg

    if (!conn.playerId) {
      if (msg.t !== 'hello') {
        staleUnauthenticated(conn)
        return
      }
      await authenticate(conn, msg)
      return
    }

    if (msg.t === 'hello') {
      sendError(conn, 'already_authenticated', 'this socket is already authenticated')
      return
    }

    try {
      await manager.handleMessage(conn, msg)
    } catch (err) {
      log.error('message handler failed', {
        playerId: conn.playerId,
        type: msg.t,
        error: err instanceof Error ? err.name : typeof err,
      })
      sendError(conn, 'server_error', 'internal server error')
    }
  }

  async function authenticate(conn: Connection, msg: Extract<ClientMessage, { t: 'hello' }>): Promise<void> {
    if (conn.authInFlight) {
      sendError(conn, 'auth_in_progress', 'hello is already being processed')
      return
    }
    conn.authInFlight = true
    try {
      const deviceIdHash = hashDeviceId(msg.deviceId)
      let tokenPlayerId: string | null = null
      if (msg.token) {
        const verified = tokens.verify(msg.token, deviceIdHash)
        if (!verified) {
          sendError(conn, 'invalid_token', 'token is invalid; retry hello without it')
          return
        }
        tokenPlayerId = verified.playerId
      }

      let record
      try {
        record = await store.upsertPlayer(deviceIdHash, msg.name, clock.now())
      } catch (err) {
        log.error('player upsert failed', { error: err instanceof Error ? err.name : typeof err })
        sendError(conn, 'server_error', 'could not authenticate')
        return
      }
      if (conn.closed) return
      if (tokenPlayerId && tokenPlayerId !== record.id) {
        sendError(conn, 'invalid_token', 'token does not match this device')
        return
      }

      const playerId = record.id
      const previous = byPlayer.get(playerId)
      if (previous && previous !== conn) {
        sendError(previous, 'replaced', 'this player connected from another socket')
        try {
          previous.socket.close(4003, 'replaced')
        } catch {
          // already closing
        }
      }

      conn.playerId = playerId
      conn.displayName = msg.name
      conn.deviceIdHash = deviceIdHash
      byPlayer.set(playerId, conn)
      if (conn.authTimer) {
        clearTimeout(conn.authTimer)
        conn.authTimer = null
      }

      const token = tokens.issue(playerId, deviceIdHash, Date.now())
      send(conn, { t: 'welcome', playerId, token })
      manager.reattach(conn)
      log.info('player authenticated', { playerId })
    } finally {
      conn.authInFlight = false
    }
  }

  function malformed(conn: Connection, message: string): void {
    conn.malformedCount++
    const safe = message.length > 200 ? `${message.slice(0, 200)}...` : message
    sendError(conn, 'bad_message', safe)
    if (conn.malformedCount > MAX_MALFORMED_MESSAGES) {
      conn.socket.close(4002, 'too many malformed messages')
    }
  }

  function staleUnauthenticated(conn: Connection): void {
    conn.malformedCount++
    sendError(conn, 'unauthenticated', 'send hello first')
    if (conn.malformedCount > MAX_MALFORMED_MESSAGES) {
      conn.socket.close(4002, 'too many unauthenticated messages')
    }
  }

  // ------------------------------------------------------------------- listen

  await new Promise<void>((resolve, reject) => {
    const onError = (err: Error): void => {
      httpServer.off('listening', onListening)
      reject(err)
    }
    const onListening = (): void => {
      httpServer.off('error', onError)
      resolve()
    }
    httpServer.once('error', onError)
    httpServer.once('listening', onListening)
    httpServer.listen(config.port, config.host)
  })

  const address = httpServer.address() as AddressInfo
  const port = address.port
  const url = `ws://127.0.0.1:${port}${WS_PATH}`

  let closing: Promise<void> | null = null
  const close = (): Promise<void> => {
    if (closing) return closing
    draining = true
    clearInterval(heartbeat)
    manager.shutdown()

    closing = (async () => {
      for (const client of wss.clients) {
        try {
          client.close(1001, 'server shutting down')
        } catch {
          // already closing
        }
      }
      await withTimeout(
        new Promise<void>((resolve) => {
          wss.close(() => resolve())
        }),
        1500,
        () => {
          for (const client of wss.clients) client.terminate()
        },
      )
      await withTimeout(
        new Promise<void>((resolve) => {
          httpServer.close(() => resolve())
        }),
        1500,
        () => httpServer.closeAllConnections(),
      )
      await store.close()
    })()

    return closing
  }

  log.info('server listening', {    port,
    persistence: config.databaseUrl ? 'postgres' : 'memory',
    production: config.isProduction,
  })

  return { config, clock, store, manager, tokens, httpServer, wss, port, url, close }
}

// -------------------------------------------------------------------- helpers

function requestPath(req: IncomingMessage): string {
  const raw = req.url ?? '/'
  const questionMark = raw.indexOf('?')
  return questionMark === -1 ? raw : raw.slice(0, questionMark)
}

/**
 * Client address used for rate limiting. Forwarded headers are trusted only
 * when `TRUST_PROXY` is set, because a client can otherwise choose another
 * player's IP and exhaust their join bucket (L2). Fly sets `Fly-Client-IP`.
 * Otherwise the rightmost `X-Forwarded-For` entry is the one our proxy
 * (ngrok, nginx) appended; entries left of it are client-controlled.
 */
function clientIp(req: IncomingMessage, trustProxy: boolean): string {
  if (trustProxy) {
    const fly = req.headers['fly-client-ip']
    if (typeof fly === 'string' && fly.trim() !== '') return fly.trim()
    const forwarded = req.headers['x-forwarded-for']
    if (typeof forwarded === 'string') {
      const last = forwarded.split(',').at(-1)?.trim()
      if (last) return last
    }
  }
  return req.socket.remoteAddress ?? 'unknown'
}

/**
 * WebSocket upgrade Origin policy. A missing Origin (native test clients,
 * non-browser tools) is allowed; an explicit allow-list wins; otherwise the
 * Origin must name the same host as the request. That keeps React Native's
 * default same-origin header working while blocking any other web page.
 */
function originAllowed(req: IncomingMessage, allowedOrigins: string[]): boolean {
  const origin = req.headers.origin
  if (typeof origin !== 'string' || origin.trim() === '') return true
  if (allowedOrigins.includes(origin)) return true
  const host = req.headers.host
  if (host === undefined) return false
  try {
    const originHost = new URL(origin).hostname
    const requestHost = new URL(`http://${host}`).hostname
    return originHost === requestHost
  } catch {
    return false
  }
}

function frameText(data: unknown): string | null {
  if (typeof data === 'string') return data
  if (Buffer.isBuffer(data)) return data.toString('utf8')
  if (Array.isArray(data)) return Buffer.concat(data as Buffer[]).toString('utf8')
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString('utf8')
  return null
}

async function withTimeout(task: Promise<void>, ms: number, onTimeout: () => void): Promise<void> {
  let timer: NodeJS.Timeout | null = null
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      onTimeout()
      resolve()
    }, ms)
    timer.unref?.()
  })
  try {
    await Promise.race([task, timeout])
  } finally {
    if (timer) clearTimeout(timer)
  }
}
