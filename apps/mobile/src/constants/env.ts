import Constants from 'expo-constants'

type Extra = {
  serverUrl?: string
  mapsConfigured?: boolean
  devTools?: boolean
}

const extra = (Constants.expoConfig?.extra ?? {}) as Extra

/** WebSocket endpoint baked in at build time (never a secret). */
export const SERVER_URL = extra.serverUrl ?? 'ws://127.0.0.1:8787'

/**
 * True when an Android Google Maps key was supplied to the native build.
 * EXPO_PUBLIC_DEN_FORCE_FALLBACK_MAP lets a keyed dev build exercise the
 * no-key raster fallback without rebuilding native code.
 */
export const MAPS_CONFIGURED =
  extra.mapsConfigured === true && process.env.EXPO_PUBLIC_DEN_FORCE_FALLBACK_MAP !== '1'

/**
 * Dev GPS override and other developer affordances are compiled into debug
 * bundles only when both the runtime `__DEV__` flag and this build-time Expo
 * variable are set. `EXPO_PUBLIC_*` is inlined by babel-preset-expo, so release
 * builds fold the condition to false and the minifier removes the dev module.
 */
export const DEV_TOOLING = __DEV__ && process.env.EXPO_PUBLIC_DEN_DEV_TOOLS === '1'

export const IS_DEV = __DEV__
