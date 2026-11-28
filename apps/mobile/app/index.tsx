import { Redirect } from 'expo-router'

import { useSession } from '../src/state/session'

export default function Index() {
  const hydrated = useSession((s) => s.hydrated)
  const introSeen = useSession((s) => s.introSeen)
  const username = useSession((s) => s.username)

  if (!hydrated) return null
  if (!introSeen) return <Redirect href="/onboarding" />
  if (!username) return <Redirect href="/username" />
  return <Redirect href="/home" />
}
