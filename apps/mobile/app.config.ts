import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { ConfigContext, ExpoConfig } from 'expo/config'

import { APP_NAME } from '../../packages/shared/src/config.ts'
import {
  APP_SCHEME,
  APP_SLUG,
  APP_VERSION,
  BRAND_COLOR,
  PACKAGE_ID,
} from './src/constants/identity.ts'

/**
 * Expo loads `.env` files from the project directory, but the repository keeps a
 * single `.env` at the workspace root. Load it without adding a dotenv dependency.
 * Values already present in the environment always win.
 */
function loadEnvFile(file: string): void {
  try {
    if (!fs.statSync(file).isFile()) return
  } catch {
    return
  }
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line)
    if (!match) continue
    const key = match[1]
    const raw = match[2]
    if (!key || raw === undefined) continue
    const value = raw.replace(/^(['"])(.*)\1$/, '$2')
    if (process.env[key] === undefined) process.env[key] = value
  }
}

loadEnvFile(path.resolve(process.cwd(), '.env'))
loadEnvFile(path.resolve(process.cwd(), '../../.env'))

function lanAddress(): string {
  const wifi: string[] = []
  const other: string[] = []
  for (const [name, addresses] of Object.entries(os.networkInterfaces())) {
    for (const address of addresses ?? []) {      if (address.family !== 'IPv4' || address.internal) continue
      if (!/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address.address)) continue
      if (name.startsWith('wl') || name.startsWith('en')) wifi.push(address.address)
      else other.push(address.address)
    }
  }
  return wifi[0] ?? other[0] ?? '127.0.0.1'
}

const mapsKey = process.env.GOOGLE_MAPS_ANDROID_API_KEY?.trim() ?? ''
const isReleaseBuild =
  process.env.DEN_RELEASE_BUILD === '1' ||
  process.env.EAS_BUILD_PROFILE === 'production' ||
  process.env.EAS_BUILD === 'true' ||
  process.env.NODE_ENV === 'production'
const devServerUrl = `ws://${lanAddress()}:8787`
const configuredServerUrl = process.env.DEN_SERVER_URL?.trim()

// A release bundle must never point at cleartext ws://. Fail the build with a
// clear message instead of shipping an app that Android will silently block
// (L8).
if (isReleaseBuild) {
  if (!configuredServerUrl) {
    throw new Error('DEN_SERVER_URL is required for a release build (use wss://…)')
  }
  if (!/^wss:\/\//i.test(configuredServerUrl)) {
    throw new Error(`DEN_SERVER_URL must use wss:// in a release build, got ${configuredServerUrl}`)
  }
}
const serverUrl = configuredServerUrl || devServerUrl

const blockedPermissions = [
  'android.permission.CAMERA',
  'android.permission.RECORD_AUDIO',
  'android.permission.READ_CONTACTS',
  'android.permission.WRITE_CONTACTS',
  'android.permission.GET_ACCOUNTS',
  'android.permission.READ_CALENDAR',
  'android.permission.WRITE_CALENDAR',
  'android.permission.READ_EXTERNAL_STORAGE',
  'android.permission.WRITE_EXTERNAL_STORAGE',
  'android.permission.READ_MEDIA_IMAGES',
  'android.permission.READ_MEDIA_VIDEO',
  'android.permission.READ_MEDIA_AUDIO',
  'android.permission.READ_MEDIA_VISUAL_USER_SELECTED',
  'android.permission.READ_SMS',
  'android.permission.RECEIVE_SMS',
  'android.permission.SEND_SMS',
  'android.permission.CALL_PHONE',
  'android.permission.READ_PHONE_STATE',
  'android.permission.READ_PHONE_NUMBERS',
  'android.permission.BODY_SENSORS',
  'android.permission.ACTIVITY_RECOGNITION',
  'android.permission.RECEIVE_BOOT_COMPLETED',
  'android.permission.BLUETOOTH',
  'android.permission.BLUETOOTH_ADMIN',
  'android.permission.BLUETOOTH_SCAN',
  'android.permission.BLUETOOTH_CONNECT',
  'android.permission.BLUETOOTH_ADVERTISE',
]

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: APP_NAME,
  slug: APP_SLUG,
  version: APP_VERSION,
  scheme: APP_SCHEME,
  orientation: 'portrait',
  userInterfaceStyle: 'automatic',
  backgroundColor: '#F7F6F2',
  platforms: ['android', 'ios'],
  icon: './assets/icon.png',
  ios: {
    bundleIdentifier: PACKAGE_ID,
    supportsTablet: false,
    infoPlist: {
      NSLocationWhenInUseUsageDescription:
        'DEN uses your location during a game so the map can place you, your hide spot and the play area. It is never tracked outside an active game.',
      NSLocationAlwaysAndWhenInUseUsageDescription:
        'DEN needs background location only while a game is running, so hiders and denners stay in sync with the screen off. Sharing stops the moment the game ends or you leave.',
      UIBackgroundModes: ['location'],
      ITSAppUsesNonExemptEncryption: false,
    },
    config: {
      googleMapsApiKey: mapsKey || undefined,
    },
  },
  android: {
    package: PACKAGE_ID,
    versionCode: 1,
    softwareKeyboardLayoutMode: 'resize',
    adaptiveIcon: {
      foregroundImage: './assets/adaptive-icon.png',
      monochromeImage: './assets/monochrome-icon.png',
      backgroundColor: BRAND_COLOR,
    },
    permissions: [
      'android.permission.ACCESS_COARSE_LOCATION',
      'android.permission.ACCESS_FINE_LOCATION',
      'android.permission.ACCESS_BACKGROUND_LOCATION',
      'android.permission.FOREGROUND_SERVICE',
      'android.permission.FOREGROUND_SERVICE_LOCATION',
      'android.permission.POST_NOTIFICATIONS',
      'android.permission.VIBRATE',
    ],
    blockedPermissions,
  },
  plugins: [
    'expo-router',
    [
      'expo-location',
      {
        locationWhenInUsePermission:
          'DEN uses your location during a game to place you on the map and keep you inside the play area.',
        locationAlwaysAndWhenInUsePermission:
          'DEN shares your location in the background only while a game is active, so the match stays fair with the screen off. It stops when the game ends.',
        isAndroidBackgroundLocationEnabled: true,
        isAndroidForegroundServiceEnabled: true,
      },
    ],
    [
      'expo-notifications',
      {
        icon: './assets/notification-icon.png',
        color: BRAND_COLOR,
        defaultChannel: 'game',
      },
    ],
    [
      'expo-splash-screen',
      {
        image: './assets/splash-icon.png',
        imageWidth: 180,
        resizeMode: 'contain',
        backgroundColor: '#F7F6F2',
        dark: {
          image: './assets/splash-icon.png',
          backgroundColor: '#141618',
        },
      },
    ],
    ['expo-secure-store', { configureAndroidBackup: true }],
    './plugins/withCleartextDebug',
    ['./plugins/withGoogleMaps', { apiKey: mapsKey || undefined }],
    './plugins/withSystemAlertWindow',
    './plugins/withReleaseBuild',
    './plugins/withIpv4First',
  ],
  extra: {
    serverUrl,
    mapsConfigured: mapsKey.length > 0,
    releaseBuild: isReleaseBuild,
  },
})
