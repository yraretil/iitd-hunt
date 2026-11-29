import { useEffect, useState } from 'react'

/**
 * Custom marker views are snapshotted on Android. Keep tracking through the
 * first layout, then stop (perf), and resume briefly whenever the visual
 * content changes so the bitmap is captured again.
 */
export function useMarkerTracks(key: string): boolean {
  const [tracks, setTracks] = useState(true)
  useEffect(() => {
    setTracks(true)
    const timer = setTimeout(() => setTracks(false), 160)
    return () => clearTimeout(timer)
  }, [key])
  return tracks
}
