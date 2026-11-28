import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { deviceId, sleep, startTestServer, TestClient, type TestServer } from './helpers'

describe('identity and tokens', () => {
  let app: TestServer

  beforeAll(async () => {
    app = await startTestServer()
  })

  afterAll(async () => {
    await app.close()
  })

  it('issues a welcome token and keeps the player id stable across reconnects', async () => {
    const device = deviceId()
    const first = await TestClient.connect(app)
    const welcome = await first.hello(device, 'Alice')
    expect(welcome.t).toBe('welcome')
    expect(typeof welcome.playerId).toBe('string')
    expect(welcome.token.length).toBeGreaterThan(20)
    expect(first.token).toBe(welcome.token)

    const second = await TestClient.connect(app)
    const again = await second.hello(device, 'Alice', first.token ?? undefined)
    expect(again.playerId).toBe(welcome.playerId)
    expect(again.token).not.toBe(welcome.token) // re-issued, same identity

    // A reconnect without the token still resolves by device id.
    const third = await TestClient.connect(app)
    const deviceOnly = await third.hello(device, 'Alice')
    expect(deviceOnly.playerId).toBe(welcome.playerId)

    first.close()
    second.close()
    third.close()
  })

  it('rejects a tampered token without killing the socket', async () => {
    const device = deviceId()
    const owner = await TestClient.connect(app)
    const welcome = await owner.hello(device, 'Bob')
    const token = welcome.token as string
    const tampered = `${token.slice(0, -2)}${token.slice(-2) === 'aa' ? 'bb' : 'aa'}`

    const client = await TestClient.connect(app)
    client.send({ t: 'hello', deviceId: device, token: tampered, name: 'Bob' })
    const error = await client.waitForError('invalid_token')
    expect(error.message).toMatch(/invalid/i)

    client.send({ t: 'hello', deviceId: device, name: 'Bob' })
    const recovered = await client.waitForType('welcome')
    expect(recovered.playerId).toBe(welcome.playerId)
    owner.close()
    client.close()
  })

  it('binds a token to the device that obtained it', async () => {
    const owner = await TestClient.connect(app)
    const welcome = await owner.hello(deviceId(), 'Owner')

    const thief = await TestClient.connect(app)
    thief.send({
      t: 'hello',
      deviceId: deviceId(),
      token: welcome.token,
      name: 'Thief',
    })
    await thief.waitForError('invalid_token')
    owner.close()
    thief.close()
  })

  it('validates usernames and requires hello before anything else', async () => {
    const client = await TestClient.connect(app)

    client.send({ t: 'create_lobby', isPublic: true })
    await client.waitForError('unauthenticated')

    client.send({ t: 'hello', deviceId: deviceId(), name: 'x' })
    const bad = await client.waitForError('bad_message')
    expect(bad.message).toMatch(/name/i)

    // The socket survives bad input and can still authenticate.
    await client.hello(deviceId(), 'Good Name')
    client.close()
  })

  it('drops the previous socket when the same player reconnects', async () => {
    const device = deviceId()
    const first = await TestClient.connect(app)
    const welcome = await first.hello(device, 'Carol')

    const replacement = await TestClient.connect(app)
    const welcome2 = await replacement.hello(device, 'Carol', welcome.token as string)
    expect(welcome2.playerId).toBe(welcome.playerId)

    const replaced = await first.waitForError('replaced')
    expect(replaced.code).toBe('replaced')
    const closed = await first.waitForClose()
    expect(closed.code).toBe(4003)
    await sleep(20)
    replacement.close()
  })
})
