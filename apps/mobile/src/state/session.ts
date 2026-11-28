import { randomUUID } from 'expo-crypto'
import * as SecureStore from 'expo-secure-store'
import { create } from 'zustand'

const KEYS = {
  deviceId: 'den.deviceId',
  token: 'den.token',
  username: 'den.username',
  introSeen: 'den.introSeen',
} as const

async function read(key: string): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(key)
  } catch {
    return null
  }
}

async function write(key: string, value: string): Promise<void> {
  try {
    await SecureStore.setItemAsync(key, value)
  } catch {
    // A locked or unavailable keystore must not brick the app; the value stays
    // in memory for this launch and the user can still play.
  }
}

async function remove(key: string): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(key)
  } catch {
    // Ignore: clearing best-effort local state.
  }
}

type SessionState = {
  hydrated: boolean
  deviceId: string | null
  token: string | null
  username: string | null
  introSeen: boolean
  hydrate: () => Promise<void>
  saveUsername: (name: string) => Promise<void>
  markIntroSeen: () => Promise<void>
  setToken: (token: string) => Promise<void>
  clearToken: () => Promise<void>
  clear: () => Promise<void>
}

let hydration: Promise<void> | null = null

export const useSession = create<SessionState>((set, get) => ({
  hydrated: false,
  deviceId: null,
  token: null,
  username: null,
  introSeen: false,

  hydrate: () => {
    if (hydration) return hydration
    hydration = (async () => {
      const [storedDevice, token, username, introSeen] = await Promise.all([
        read(KEYS.deviceId),
        read(KEYS.token),
        read(KEYS.username),
        read(KEYS.introSeen),
      ])
      let deviceId = storedDevice
      if (!deviceId) {
        deviceId = randomUUID()
        await write(KEYS.deviceId, deviceId)
      }
      set({
        hydrated: true,
        deviceId,
        token,
        username,
        introSeen: introSeen === '1',
      })
    })()
    return hydration
  },

  saveUsername: async (name: string) => {
    const username = name.trim()
    set({ username, introSeen: true })
    await Promise.all([write(KEYS.username, username), write(KEYS.introSeen, '1')])
  },

  markIntroSeen: async () => {
    set({ introSeen: true })
    await write(KEYS.introSeen, '1')
  },

  setToken: async (token: string) => {
    set({ token })
    await write(KEYS.token, token)
  },

  clearToken: async () => {
    set({ token: null })
    await remove(KEYS.token)
  },

  clear: async () => {
    const deviceId = get().deviceId
    set({ token: null, username: null, introSeen: false, hydrated: true })
    await Promise.all([remove(KEYS.token), remove(KEYS.username), remove(KEYS.introSeen)])
    if (deviceId) await write(KEYS.deviceId, deviceId)
  },
}))
