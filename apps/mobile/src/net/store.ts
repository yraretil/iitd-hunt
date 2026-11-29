import type {
  ClientMessage,
  Fix,
  GameSettings,
  GameSettingsPatch,
  HostAction,
  Intent,
  LobbySummary,
  LobbyView,
  MyGameSummary,
  ReplayDoc,
  ServerMessage,
} from '@den/shared'
import type { Circle } from '@den/shared'
import { isReplayDoc } from '@den/shared'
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
  myGames: MyGameSummary[] | null
  gamesLoading: boolean
  gamesError: string | null
  replay: ReplayDoc | null
  replayGameId: string | null
  replayLoading: boolean
  replayError: string | null
  credentialsKey: string | null
  connect: (credentials: Credentials) => void
  disconnect: () => void
  createLobby: (settings: GameSettings, isPublic: boolean) => boolean
  joinLobby: (code: string) => boolean
  listLobbies: (near: { lat: number; lng: number }) => boolean
  listMyGames: () => boolean
  loadReplay: (gameId: string) => boolean
  clearReplay: () => void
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

/** Requests waiting for the next (re)connect, so a drop never strands a screen. */
let wantGames = false
let wantReplay: string | null = null
let replayAttempts = 0
let replayRetryTimer: ReturnType<typeof setTimeout> | null = null

/** Data requests are quiet: the screen already shows a reconnect banner. */
function sendQuiet(message: ClientMessage): boolean {
  return socket?.send(message) ?? false
}

function clearReplayRetry(): void {
  if (replayRetryTimer) {
    clearTimeout(replayRetryTimer)
    replayRetryTimer = null
  }
}

/** A replay row is written just after the game row; retry that short gap. */
function retryReplaySoon(gameId: string): void {
  if (replayAttempts >= 3 || replayRetryTimer) return
  replayAttempts += 1
  replayRetryTimer = setTimeout(() => {
    replayRetryTimer = null
    if (useNetStore.getState().replayGameId !== gameId) return
    sendQuiet({ t: 'get_replay', gameId })
  }, 1_700)
}

function replayErrorFor(code: string, fallback: string): string {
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
    myGames: null,
    gamesLoading: false,
    gamesError: null,
    replay: null,
    replayGameId: null,
    replayLoading: false,
    replayError: null,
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
      wantGames = false
      wantReplay = null
      replayAttempts = 0
      clearReplayRetry()
      set({
        status: 'closed',
        playerId: null,
        lobby: null,
        lobbies: [],
        view: null,
        credentialsKey: null,
        gamesLoading: false,
        replayLoading: false,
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

    listMyGames: () => {
      set({ gamesError: null, gamesLoading: true })
      wantGames = true
      return sendQuiet({ t: 'list_my_games' })
    },

    loadReplay: (gameId) => {
      clearReplayRetry()
      replayAttempts = 0
      wantReplay = gameId
      set((state) => ({
        replay: state.replayGameId === gameId ? state.replay : null,
        replayGameId: gameId,
        replayLoading: true,
        replayError: null,
      }))
      return sendQuiet({ t: 'get_replay', gameId })
    },

    clearReplay: () => {
      clearReplayRetry()
      wantReplay = null
      replayAttempts = 0
      set({
        replay: null,
        replayGameId: null,
        replayLoading: false,
        replayError: null,
      })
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
          if (wantGames) sendQuiet({ t: 'list_my_games' })
          if (wantReplay) sendQuiet({ t: 'get_replay', gameId: wantReplay })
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
        case 'my_games': {
          wantGames = false
          set({ myGames: message.items, gamesLoading: false, gamesError: null })
          break
        }
        case 'replay': {
          const current = get().replayGameId
          if (current === null || message.gameId !== current) break
          clearReplayRetry()
          replayAttempts = 0
          wantReplay = null
          if (!isReplayDoc(message.replay)) {
            set({
              replayLoading: false,
              replayError: 'This replay is from an unsupported version.',
            })
            break
          }
          set({
            replay: message.replay,
            replayGameId: message.replay.gameId,
            replayLoading: false,
            replayError: null,
          })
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
          // Background lobby polling backs off on its own; never toast it.
          if (message.code === 'rate_limited' && /lobby browsing/.test(message.message ?? '')) break
          // A message raced the handshake; the welcome that follows resyncs state.
          if (message.code === 'unauthenticated' && get().status !== 'open') break
          if (get().replayLoading && get().replayGameId !== null) {
            const gameId = get().replayGameId
            if (gameId !== null && message.code === 'not_available' && replayAttempts < 3) {
              retryReplaySoon(gameId)
              break
            }
            wantReplay = null
            set({
              replayLoading: false,
              replayError: replayErrorFor(message.code, message.message),
            })
            break
          }
          if (get().gamesLoading) {
            wantGames = false
            set({
              gamesLoading: false,
              gamesError: replayErrorFor(message.code, message.message),
            })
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
