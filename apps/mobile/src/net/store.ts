import type {
  ClientMessage,
  Fix,
  GameSettings,
  GameSettingsPatch,
  HostAction,
  Intent,
  LobbySummary,
  LobbyView,
  ServerMessage,
} from '@den/shared'
import type { Circle } from '@den/shared'
import { create } from 'zustand'

import { showToast } from '../ui/Toast'
import { useSession } from '../state/session'
import { DenSocket } from './client'
import { applyViewPatch } from './parse'
import type { ConnectionStatus, Notice, NoticeEntry, PlayerView } from './types'

type Credentials = { deviceId: string; token?: string; name: string }

type NetState = {
  status: ConnectionStatus
  statusDetail: string | null
  playerId: string | null
  lobby: LobbyView | null
  lobbies: LobbySummary[]
  view: PlayerView | null
  notices: NoticeEntry[]
  lastNotice: Notice | null
  lastError: { code: string; message: string; at: number } | null
  lobbiesLoading: boolean
  credentialsKey: string | null
  connect: (credentials: Credentials) => void
  disconnect: () => void
  createLobby: (settings: GameSettings, isPublic: boolean) => boolean
  joinLobby: (code: string) => boolean
  listLobbies: (near: { lat: number; lng: number }) => boolean
  leaveLobby: () => void
  updateSettings: (patch: GameSettingsPatch) => boolean
  setPlayArea: (circle: Circle) => boolean
  volunteer: (value: boolean) => boolean
  startGame: (dennerIds?: string[]) => boolean
  sendIntent: (intent: Intent) => boolean
  sendHost: (action: HostAction) => boolean
  sendLocation: (fix: Fix) => boolean
  sendLocationLost: (reason: 'permission' | 'services_off') => boolean
  clearLobby: () => void
}

let socket: DenSocket | null = null
let noticeSeq = 0

function getSocket(): DenSocket {
  if (socket) return socket
  socket = new DenSocket({
    onMessage: (message) => useNetStore.getState().handleMessage(message),
    onStatus: (status, detail) =>
      useNetStore.setState({
        status,
        statusDetail: detail ?? null,
        ...(status === 'reconnecting' ? { lobbiesLoading: false } : {}),
      }),
  })
  return socket
}

function send(message: ClientMessage): boolean {
  if (socket?.send(message)) return true
  showToast('Not connected — retrying in the background', 'warn')
  return false
}

export const useNetStore = create<NetState & { handleMessage: (message: ServerMessage<PlayerView, Notice>) => void }>(
  (set, get) => ({
    status: 'idle',
    statusDetail: null,
    playerId: null,
    lobby: null,
    lobbies: [],
    view: null,
    notices: [],
    lastNotice: null,
    lastError: null,
    lobbiesLoading: false,
    credentialsKey: null,

    connect: (credentials) => {
      const key = `${credentials.deviceId}:${credentials.name}`
      const current = get()
      const live = current.status === 'connecting' || current.status === 'open' || current.status === 'reconnecting'
      if (live && current.credentialsKey === key) {
        getSocket().setCredentials(credentials)
        return
      }
      set({ credentialsKey: key, status: 'connecting', statusDetail: null, lastError: null })
      getSocket().connect(credentials)
    },

    disconnect: () => {
      getSocket().close()
      set({
        status: 'closed',
        playerId: null,
        lobby: null,
        lobbies: [],
        view: null,
        credentialsKey: null,
      })
    },

    createLobby: (settings, isPublic) => {
      set({ lobby: null, view: null, lastError: null })
      return send({ t: 'create_lobby', settings, isPublic })
    },

    joinLobby: (code) => {
      set({ lastError: null })
      return send({ t: 'join_lobby', code })
    },

    listLobbies: (near) => {
      set({ lobbiesLoading: true })
      const ok = send({ t: 'list_lobbies', near })
      if (!ok) set({ lobbiesLoading: false })
      return ok
    },

    leaveLobby: () => {
      send({ t: 'leave_lobby' })
      set({ lobby: null, view: null, notices: [], lastNotice: null })
    },

    updateSettings: (patch) => send({ t: 'update_settings', patch }),

    setPlayArea: (circle) => send({ t: 'set_play_area', circle }),

    volunteer: (value) => send({ t: 'volunteer', value }),

    startGame: (dennerIds) =>
      send({ t: 'start_game', ...(dennerIds && dennerIds.length > 0 ? { dennerIds } : {}) }),

    sendIntent: (intent) => send({ t: 'intent', intent }),

    sendHost: (action) => send({ t: 'host', action }),

    sendLocation: (fix) => socket?.send({ t: 'location', fix }) ?? false,

    sendLocationLost: (reason) => socket?.send({ t: 'location_lost', reason }) ?? false,

    clearLobby: () => set({ lobby: null, view: null, notices: [], lastNotice: null }),

    handleMessage: (message) => {
      switch (message.t) {
        case 'welcome': {
          set({ playerId: message.playerId })
          getSocket().setToken(message.token)
          void useSession.getState().setToken(message.token)
          break
        }
        case 'lobby': {
          set({ lobby: message.lobby, lobbiesLoading: false })
          break
        }
        case 'lobbies': {
          set({ lobbies: message.items, lobbiesLoading: false })
          break
        }
        case 'view': {
          set({ view: message.full })
          break
        }
        case 'view_patch': {
          set((state) => ({ view: applyViewPatch(state.view, message.patch) }))
          break
        }
        case 'notice': {
          noticeSeq += 1
          const entry: NoticeEntry = { id: noticeSeq, notice: message.notice, at: Date.now() }
          set((state) => ({
            lastNotice: message.notice,
            notices: [...state.notices.slice(-29), entry],
          }))
          // Game notices render as deliberate in-game banners; the lobby does
          // not use them. Keeping the toast off here also avoids a phase-change
          // toast racing the first in-game view and covering the timer.
          break
        }
        case 'error': {
          if (message.code === 'invalid_token' || message.code === 'replaced') {
            // Expected after a dev-server restart: drop the stale token and
            // re-authenticate silently instead of alarming the player.
            if (message.code === 'invalid_token') {
              getSocket().forgetToken()
              void useSession.getState().clearToken()
              setTimeout(() => {
                getSocket().reauthenticate()
              }, 150)
            }
            break
          }
          set({ lastError: { code: message.code, message: message.message, at: Date.now() } })
          showToast(message.message, 'error')
          break
        }
        case 'pong':
          break
      }
    },
  }),
)
