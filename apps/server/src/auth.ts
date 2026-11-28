import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

/**
 * Identity tokens.
 *
 * A token is `v1.<payload>.<signature>` where payload is base64url JSON
 * `{ pid, did, iat }` and signature is HMAC-SHA256 over `v1.<payload>`.
 * `did` is the SHA-256 hash of the device id, so the token only works for the
 * device that obtained it. Tokens have no expiry: they are anonymous device
 * credentials, and re-issuing on every `hello` lets the server rotate secrets
 * by invalidating every old token at once.
 */

const VERSION = 'v1'

export type TokenPayload = {
  /** Stable player id. */
  pid: string
  /** Device-id hash the token is bound to. */
  did: string
  /** Issued-at, ms epoch. */
  iat: number
}

export type VerifiedToken = { playerId: string; deviceIdHash: string }

/** Hex SHA-256 of the raw device id. The device id itself is never stored. */
export function hashDeviceId(deviceId: string): string {
  return createHash('sha256').update(deviceId, 'utf8').digest('hex')
}

export class TokenService {
  private readonly key: Buffer

  constructor(secret: string) {
    if (!secret) throw new Error('token secret is empty')
    this.key = Buffer.from(secret, 'utf8')
  }

  issue(playerId: string, deviceIdHash: string, now = Date.now()): string {
    const payload: TokenPayload = { pid: playerId, did: deviceIdHash, iat: now }
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
    const body = `${VERSION}.${encoded}`
    const signature = createHmac('sha256', this.key).update(body, 'utf8').digest('base64url')
    return `${body}.${signature}`
  }

  /** Verifies signature, version, shape and device binding. Never throws. */
  verify(token: string, deviceIdHash: string): VerifiedToken | null {
    const parts = token.split('.')
    if (parts.length !== 3) return null
    const [version, encoded, signature] = parts
    if (version !== VERSION || !encoded || !signature) return null

    const body = `${version}.${encoded}`
    const expected = createHmac('sha256', this.key).update(body, 'utf8').digest()
    let supplied: Buffer
    try {
      supplied = Buffer.from(signature, 'base64url')
    } catch {
      return null
    }
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return null

    let payload: unknown
    try {
      payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'))
    } catch {
      return null
    }
    if (typeof payload !== 'object' || payload === null) return null
    const record = payload as Record<string, unknown>
    if (
      typeof record.pid !== 'string' ||
      record.pid.length === 0 ||
      record.pid.length > 64 ||
      typeof record.did !== 'string' ||
      typeof record.iat !== 'number'
    ) {
      return null
    }
    // Constant-time compare of the device binding; hashes are fixed-length hex.
    const suppliedDid = Buffer.from(record.did, 'utf8')
    const expectedDid = Buffer.from(deviceIdHash, 'utf8')
    if (
      suppliedDid.length !== expectedDid.length ||
      !timingSafeEqual(suppliedDid, expectedDid)
    ) {
      return null
    }
    return { playerId: record.pid, deviceIdHash: record.did }
  }
}
