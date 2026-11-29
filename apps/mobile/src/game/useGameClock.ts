import { useEffect, useState } from 'react'

import { useNetStore } from '../net/store'

/**
 * A local 1 Hz clock anchored to the server's `view.now`. The server sends a
 * new `now` on every projection, so drift is corrected continuously instead of
 * accumulating from a client `Date.now()` base.
 */
export function useGameClock(): number {
  const serverNow = useNetStore((s) => s.view?.now ?? null)
  const [now, setNow] = useState(() => serverNow ?? Date.now())

  useEffect(() => {
    if (serverNow !== null) setNow(serverNow)
  }, [serverNow])

  useEffect(() => {
    const timer = setInterval(() => setNow((value) => value + 1000), 1000)
    return () => clearInterval(timer)
  }, [])

  return now
}
