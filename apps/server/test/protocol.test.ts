import { readdir, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { deviceId, sleep, startTestServer, TestClient, type TestServer } from './helpers'

const MAX_PAYLOAD_BYTES = 16 * 1024

describe('protocol hardening', () => {
  let app: TestServer

  beforeAll(async () => {
    app = await startTestServer()
  })

  afterAll(async () => {
    await app.close()
  })

  it('serves the health endpoint', async () => {
    const res = await fetch(`http://127.0.0.1:${app.port}/healthz`)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'ok' })
  })

  it('answers ping with pong once authenticated', async () => {
    const client = await TestClient.connect(app)
    await client.hello(deviceId(), 'Ping Person')
    client.send({ t: 'ping' })
    await client.waitForType('pong')
    client.close()
  })

  it('reports malformed JSON and keeps the socket alive', async () => {
    const client = await TestClient.connect(app)
    await client.hello(deviceId(), 'Malformed Person')

    client.sendRaw('{not json')
    const error = await client.waitForError('bad_message')
    expect(error.message).toMatch(/json/i)

    client.send({ t: 'ping' })
    await client.waitForType('pong')
    client.close()
  })

  it('validates message payloads with the shared zod schemas', async () => {
    const client = await TestClient.connect(app)
    await client.hello(deviceId(), 'Schema Person')

    client.send({ t: 'location', fix: { lat: 999, lng: 0, accuracy: 5, ts: Date.now() } })
    const error = await client.waitForError('bad_message')
    expect(error.message).toMatch(/lat/i)

    client.send({ t: 'join_lobby', code: 'lowercase' })
    await client.waitForError('bad_message')

    client.send({ t: 'ping' })
    await client.waitForType('pong')
    client.close()
  })

  it('rejects binary frames', async () => {
    const client = await TestClient.connect(app)
    await client.hello(deviceId(), 'Binary Person')
    client.sendRaw(Buffer.from('hello'), true)
    const error = await client.waitForError('bad_message')
    expect(error.message).toMatch(/binary/i)
    client.close()
  })

  it('closes a socket that keeps sending garbage', async () => {
    const client = await TestClient.connect(app)
    for (let i = 0; i < 10; i++) client.sendRaw('nope')
    const closed = await client.waitForClose(5_000)
    expect(closed.code).toBe(4002)
    client.close()
  })

  it('closes a socket that never authenticates', async () => {
    const client = await TestClient.connect(app)
    for (let i = 0; i < 10; i++) client.send({ t: 'ping' })
    // First responses are "unauthenticated" errors; after the malformed budget
    // the socket is closed with 4002.
    await client.waitForError('unauthenticated')
    const closed = await client.waitForClose(5_000)
    expect(closed.code).toBe(4002)
    client.close()
  })

  it('drops oversized frames with WebSocket code 1009', async () => {
    const client = await TestClient.connect(app)
    await client.hello(deviceId(), 'Large Person')
    const padding = 'x'.repeat(MAX_PAYLOAD_BYTES + 1024)
    client.sendRaw(JSON.stringify({ t: 'ping', padding }))
    const closed = await client.waitForClose(5_000)
    expect(closed.code).toBe(1009)
    client.close()
  })

  it('token-buckets message floods and closes persistent abusers', async () => {
    const client = await TestClient.connect(app)
    await client.hello(deviceId(), 'Flood Person')
    for (let i = 0; i < 120; i++) client.send({ t: 'ping' })
    await client.waitForError('rate_limited')
    const closed = await client.waitForClose(10_000)
    expect(closed.code).toBe(4029)
    client.close()
  })

  it('sends every client frame through src/send.ts', async () => {
    const root = fileURLToPath(new URL('../src', import.meta.url))
    const files = await walk(root)
    const offenders: string[] = []
    for (const file of files) {
      if (file.endsWith('send.ts')) continue
      const body = await readFile(file, 'utf8')
      if (/\.send\(/.test(body)) offenders.push(file)
    }
    expect(offenders).toEqual([])
  })
})

async function walk(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true })
  const files: string[] = []
  for (const entry of entries) {
    const path = `${dir}/${entry.name}`
    if (entry.isDirectory()) files.push(...(await walk(path)))
    else if (entry.name.endsWith('.ts')) files.push(path)
  }
  return files
}
