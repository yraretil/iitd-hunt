import React, { createContext, useContext, useEffect } from 'react'
import { createStore, useStore, type StoreApi } from 'zustand'

import { clamp, type ReplaySpeed } from './format'

/**
 * Per-viewer playback clock. Kept out of React state so a 30 Hz frame only
 * re-renders the timeline and the dynamic map layer, never the tile map or the
 * memoised full paths.
 */
export type PlaybackState = {
  t: number
  start: number
  end: number
  playing: boolean
  speed: ReplaySpeed
  seek: (t: number) => void
  setT: (t: number) => void
  setPlaying: (playing: boolean) => void
  toggle: () => void
  setSpeed: (speed: ReplaySpeed) => void
}

export type PlaybackStore = StoreApi<PlaybackState>

export function createPlaybackStore(start: number, end: number): PlaybackStore {
  return createStore<PlaybackState>((set, get) => ({
    t: start,
    start,
    end,
    playing: false,
    speed: 1,
    setT: (t) => set({ t: clamp(t, get().start, get().end) }),
    seek: (t) => set({ t: clamp(t, get().start, get().end) }),
    setPlaying: (playing) => set({ playing }),
    toggle: () => {
      const state = get()
      if (!state.playing && state.t >= state.end - 1) {
        set({ t: state.start, playing: true })
        return
      }
      set({ playing: !state.playing })
    },
    setSpeed: (speed) => set({ speed }),
  }))
}

const PlaybackContext = createContext<PlaybackStore | null>(null)

export function PlaybackProvider({
  store,
  children,
}: {
  store: PlaybackStore
  children: React.ReactNode
}) {
  return <PlaybackContext.Provider value={store}>{children}</PlaybackContext.Provider>
}

export function usePlayback<T>(selector: (state: PlaybackState) => T): T {
  const store = useContext(PlaybackContext)
  if (!store) throw new Error('usePlayback must be used inside a replay viewer')
  return useStore(store, selector)
}

export function usePlaybackStore(): PlaybackStore {
  const store = useContext(PlaybackContext)
  if (!store) throw new Error('usePlaybackStore must be used inside a replay viewer')
  return store
}

/** Drives the clock at 30 Hz while playing. Mount once per viewer. */
export function PlaybackDriver({ store }: { store: PlaybackStore }) {
  const playing = useStore(store, (state) => state.playing)
  const speed = useStore(store, (state) => state.speed)

  useEffect(() => {
    if (!playing) return
    let raf = 0
    let previous = performance.now()
    let lastPaint = 0
    const frame = (now: number) => {
      if (now - lastPaint >= 30) {
        const delta = now - previous
        previous = now
        lastPaint = now
        const state = store.getState()
        const next = state.t + delta * speed
        if (next >= state.end) {
          state.setT(state.end)
          state.setPlaying(false)
          return
        }
        state.setT(next)
      }
      raf = requestAnimationFrame(frame)
    }
    raf = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(raf)
  }, [playing, speed, store])

  return null
}
