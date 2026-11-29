import { Appearance } from 'react-native'
import * as SecureStore from 'expo-secure-store'

export type ThemePreference = 'system' | 'light' | 'dark'
export type ResolvedTheme = 'light' | 'dark'

const KEY = 'den.themePref'

function isPreference(value: string | null): value is ThemePreference {
  return value === 'system' || value === 'light' || value === 'dark'
}

/**
 * Read once per launch. Sync on purpose: tokens freeze the palette when the
 * module graph loads, before the first screen renders, so a stored choice
 * never flashes the other theme.
 */
function readStored(): ThemePreference {
  try {
    const stored = SecureStore.getItem(KEY)
    return isPreference(stored) ? stored : 'system'
  } catch {
    return 'system'
  }
}

export function resolveTheme(pref: ThemePreference): ResolvedTheme {
  if (pref === 'system') return Appearance.getColorScheme() === 'dark' ? 'dark' : 'light'
  return pref
}

let preference: ThemePreference = readStored()

/** The preference the user picked (may be "system"). */
export function getThemePreference(): ThemePreference {
  return preference
}

/** Persist a choice. Styles are static, so the caller reloads the JS bundle. */
export function saveThemePreference(next: ThemePreference): void {
  preference = next
  try {
    SecureStore.setItem(KEY, next)
  } catch {
    // A locked keystore leaves the choice in memory for this launch.
  }
}

/** Theme resolved at startup; the palette in tokens.ts is built from this. */
export const startupTheme: ResolvedTheme = resolveTheme(preference)

export const isDarkTheme = startupTheme === 'dark'
