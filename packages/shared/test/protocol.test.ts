import { describe, expect, it } from 'vitest'
import {
  ClientMessageSchema,
  parseClientMessage,
  UsernameSchema,
} from '../src/protocol'
import type { ClientMessage, ServerMessage } from '../src/protocol'
import { defaultSettings } from '../src/settings'

const fix = { lat: 28.545, lng: 77.1926, accuracy: 12, ts: 1_700_000_000_000 }

const validMessages: ClientMessage[] = [
  { t: 'hello', deviceId: 'device-1', name: 'Alice' },
  { t: 'hello', deviceId: 'device-1', token: 'tok', name: 'Bob_99' },
  { t: 'create_lobby', isPublic: true },
  { t: 'create_lobby', isPublic: false, settings: { mode: 'manhunt', maxPlayers: 8 } },
  { t: 'join_lobby', code: 'ABCDEF' },
  { t: 'list_lobbies', near: { lat: 28.545, lng: 77.1926 } },
  { t: 'leave_lobby' },
  {
    t: 'update_settings',
    patch: {
      headstartSec: 600,
      shrink: { ...defaultSettings('hide_seek').shrink, enabled: true, phases: 3 },
    },
  },
  {
    t: 'set_play_area',
    circle: { center: { lat: 28.545, lng: 77.1926 }, radius: 1200 },
  },
  { t: 'volunteer', value: true },
  { t: 'start_game' },
  { t: 'start_game', dennerIds: ['p1', 'p2'] },
  { t: 'location', fix },
  { t: 'location', fix: { ...fix, speed: null, mocked: true } },
  { t: 'location_lost', reason: 'permission' },
  { t: 'location_lost', reason: 'services_off' },
  { t: 'intent', intent: { kind: 'lock' } },
  { t: 'intent', intent: { kind: 'relocate' } },
  { t: 'intent', intent: { kind: 'tag' } },
  { t: 'intent', intent: { kind: 'decoy' } },
  { t: 'intent', intent: { kind: 'tag_response', tagId: 'tag-1', accept: false } },
  { t: 'intent', intent: { kind: 'volunteer', value: true } },
  { t: 'host', action: { kind: 'end_game' } },
  { t: 'host', action: { kind: 'kick', target: 'p9' } },
  { t: 'host', action: { kind: 'resolve_dispute', tagId: 'tag-2', upheld: true } },
  { t: 'ping' },
]

describe('ClientMessageSchema', () => {
  it('accepts every valid message shape', () => {
    for (const message of validMessages) {
      const result = ClientMessageSchema.safeParse(message)
      expect(result.success, JSON.stringify(message)).toBe(true)
    }
  })

  it('trims usernames and strips unknown keys', () => {
    const result = ClientMessageSchema.parse({
      t: 'hello',
      deviceId: 'device-1',
      name: '  Alice  ',
      extra: 'ignored',
    })
    expect(result).toEqual({ t: 'hello', deviceId: 'device-1', name: 'Alice' })
    expect(result).not.toHaveProperty('extra')
  })

  it('rejects unknown message types and missing payloads', () => {
    expect(ClientMessageSchema.safeParse({ t: 'launch_missiles' }).success).toBe(false)
    expect(ClientMessageSchema.safeParse({}).success).toBe(false)
    expect(ClientMessageSchema.safeParse({ t: 'create_lobby' }).success).toBe(false)
    expect(ClientMessageSchema.safeParse({ t: 'join_lobby' }).success).toBe(false)
  })

  it('rejects out-of-range coordinates and accuracies', () => {
    const bad = [
      { ...fix, lat: 90.1 },
      { ...fix, lat: -90.1 },
      { ...fix, lng: 180.1 },
      { ...fix, lng: -180.1 },
      { ...fix, accuracy: -1 },
      { ...fix, accuracy: 10_001 },
      { ...fix, accuracy: Number.NaN },
      { ...fix, accuracy: Number.POSITIVE_INFINITY },
      { ...fix, lat: Number.NaN },
      { ...fix, ts: -1 },
      { ...fix, ts: 1.5 },
      { ...fix, speed: Number.POSITIVE_INFINITY },
      { ...fix, ts: undefined },
    ]
    for (const badFix of bad) {
      expect(ClientMessageSchema.safeParse({ t: 'location', fix: badFix }).success).toBe(false)
    }
  })

  it('rejects invalid lobby codes', () => {
    for (const code of ['ABC', 'ABC12', 'abcDEF', 'ABCDE0', 'ABCDEI', 'ABCDE1', 'ABCDE ']) {
      expect(
        ClientMessageSchema.safeParse({ t: 'join_lobby', code }).success,
        code,
      ).toBe(false)
    }
  })

  it('rejects oversized strings and lists', () => {
    expect(
      ClientMessageSchema.safeParse({ t: 'hello', deviceId: 'd'.repeat(129), name: 'Alice' })
        .success,
    ).toBe(false)
    expect(
      ClientMessageSchema.safeParse({
        t: 'hello',
        deviceId: 'device-1',
        token: 't'.repeat(2049),
        name: 'Alice',
      }).success,
    ).toBe(false)
    expect(
      ClientMessageSchema.safeParse({
        t: 'start_game',
        dennerIds: Array.from({ length: 25 }, (_, i) => `p${i}`),
      }).success,
    ).toBe(false)
  })

  it('validates play areas against the settings bounds', () => {
    for (const radius of [99, 5001]) {
      expect(
        ClientMessageSchema.safeParse({
          t: 'set_play_area',
          circle: { center: { lat: 0, lng: 0 }, radius },
        }).success,
      ).toBe(false)
    }
  })

  it('validates intents and host actions', () => {
    expect(
      ClientMessageSchema.safeParse({
        t: 'intent',
        intent: { kind: 'tag_response', tagId: '', accept: true },
      }).success,
    ).toBe(false)
    expect(
      ClientMessageSchema.safeParse({ t: 'intent', intent: { kind: 'dance' } }).success,
    ).toBe(false)
    expect(
      ClientMessageSchema.safeParse({ t: 'host', action: { kind: 'kick', target: '' } }).success,
    ).toBe(false)
    expect(
      ClientMessageSchema.safeParse({ t: 'host', action: { kind: 'nuke' } }).success,
    ).toBe(false)
    expect(
      ClientMessageSchema.safeParse({ t: 'location_lost', reason: 'battery' }).success,
    ).toBe(false)
  })
})

describe('UsernameSchema', () => {
  it('accepts valid display names', () => {
    for (const name of ['Alice', 'bob_99', 'A B', 'a.b-c', 'x'.repeat(16)]) {
      expect(UsernameSchema.safeParse(name).success, name).toBe(true)
    }
  })

  it('rejects names outside the length and character rules', () => {
    for (const name of ['ab', 'x'.repeat(17), 'Alice!', 'naïve', 'emoji😀', '   ']) {
      expect(UsernameSchema.safeParse(name).success, name).toBe(false)
    }
  })

  it('rejects blocked names, including leetspeak variants', () => {
    for (const name of ['f4gg0t', 'n1gger', 'sh1thead', 'F_u_c_k', 'B1TCH']) {
      expect(UsernameSchema.safeParse(name).success, name).toBe(false)
    }
    expect(UsernameSchema.safeParse('Shiva').success).toBe(true)
  })
})

describe('parseClientMessage', () => {
  it('returns the parsed message on success', () => {
    const result = parseClientMessage({ t: 'ping' })
    expect(result).toEqual({ ok: true, msg: { t: 'ping' } })
  })

  it('returns a readable field-level error on failure', () => {
    const result = parseClientMessage({ t: 'location', fix: { ...fix, lat: 91 } })
    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('expected failure')
    expect(result.error).toMatch(/lat/)
  })

  it('rejects non-object payloads', () => {
    for (const raw of [null, undefined, 'ping', 42, [], true]) {
      const result = parseClientMessage(raw)
      expect(result.ok).toBe(false)
    }
  })
})

describe('ServerMessage', () => {
  it('accepts engine-provided view and notice types through the generics', () => {
    type View = { phase: 'hunt' }
    type Notice = { type: 'game_over'; winner: 'hiders' }
    const messages: Array<ServerMessage<View, Notice>> = [
      { t: 'welcome', playerId: 'p1', token: 'tok' },
      {
        t: 'lobby',
        lobby: {
          id: 'l1',
          code: 'ABCDEF',
          name: 'Campus',
          mode: 'hide_seek',
          isPublic: false,
          hostId: 'p1',
          players: [{ id: 'p1', name: 'Alice', isHost: true }],
          maxPlayers: 12,
          settings: defaultSettings('hide_seek'),
        },
      },
      {
        t: 'lobbies',
        items: [
          {
            id: 'l2',
            name: 'Park',
            mode: 'manhunt',
            players: 3,
            max: 12,
            distanceBucket: '1–2 km',
          },
        ],
      },
      { t: 'view', full: { phase: 'hunt' } },
      { t: 'view_patch', patch: { phase: 'hunt' } },
      { t: 'notice', notice: { type: 'game_over', winner: 'hiders' } },
      { t: 'error', code: 'lobby_full', message: 'Lobby is full' },
      { t: 'pong' },
    ]
    expect(messages.map((m) => m.t)).toEqual([
      'welcome',
      'lobby',
      'lobbies',
      'view',
      'view_patch',
      'notice',
      'error',
      'pong',
    ])
  })
})
