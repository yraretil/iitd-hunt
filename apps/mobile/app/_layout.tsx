import React, { useEffect } from 'react'
import { LogBox, StyleSheet } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { StatusBar } from 'expo-status-bar'
import { Stack } from 'expo-router'
import * as SplashScreen from 'expo-splash-screen'
import * as Notifications from 'expo-notifications'
import { useFonts } from 'expo-font'
import * as SystemUI from 'expo-system-ui'

import { useSession } from '../src/state/session'
import { useNetStore } from '../src/net/store'
import { ensureNotificationChannel } from '../src/location/permissions'
// Register the background location task at startup, not only when the game route loads.
import '../src/location/tracking'
import { BottomSheetModalProvider } from '../src/ui/Sheet'
import { ToastHost } from '../src/ui/Toast'
import { colors, fonts } from '../src/ui/tokens'
import { isDarkTheme } from '../src/ui/theme'

void SplashScreen.preventAutoHideAsync().catch(() => undefined)

// Reanimated emits one warning per bottom-sheet style hook; TaskManager warns
// when the background task is probed before registration. Both are noise in an
// otherwise clean dev log, so filter exactly those two messages.
if (__DEV__) {
  const originalWarn = console.warn
  console.warn = (...args: unknown[]) => {
    const first = args[0]
    if (
      typeof first === 'string' &&
      (first.includes('[Reanimated] Dependencies should only be used on the web') ||
        first.includes('No task registered for key expo-task-manager'))
    ) {
      return
    }
    originalWarn(...(args as Parameters<typeof console.warn>))
  }
}

// Bottom-sheet/reanimated internals pass web-only dependency arrays; the
// warning is noise on native and repeated on every frame.
LogBox.ignoreLogs(['[Reanimated] Dependencies should only be used on the web'])

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
})

export default function RootLayout() {
  const hydrated = useSession((s) => s.hydrated)
  const hydrate = useSession((s) => s.hydrate)
  const deviceId = useSession((s) => s.deviceId)
  const username = useSession((s) => s.username)
  const connect = useNetStore((s) => s.connect)
  const disconnect = useNetStore((s) => s.disconnect)

  const [fontsLoaded] = useFonts({
    [fonts.mono]: require('../assets/fonts/JetBrainsMono-Medium.ttf'),
  })

  useEffect(() => {
    void hydrate()
    void SystemUI.setBackgroundColorAsync(colors.canvas)
    void ensureNotificationChannel()
  }, [hydrate])

  useEffect(() => {
    if (!hydrated) return
    if (deviceId && username) {
      const token = useSession.getState().token
      connect({ deviceId, name: username, token: token ?? undefined })
    } else {
      disconnect()
    }
    // `token` is intentionally read from the store: receiving a fresh welcome
    // token must not tear down the socket.
  }, [connect, deviceId, disconnect, hydrated, username])

  const ready = fontsLoaded && hydrated

  useEffect(() => {
    if (ready) void SplashScreen.hideAsync().catch(() => undefined)
  }, [ready])

  if (!ready) return null

  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <BottomSheetModalProvider>
          <StatusBar style={isDarkTheme ? 'light' : 'dark'} />
          <Stack
            screenOptions={{
              headerShown: false,
              animation: 'fade',
              contentStyle: { backgroundColor: colors.canvas },
            }}
          >
            <Stack.Screen name="index" />
            <Stack.Screen name="onboarding" options={{ animation: 'fade' }} />
            <Stack.Screen name="username" options={{ animation: 'slide_from_right' }} />
            <Stack.Screen name="home" options={{ animation: 'fade' }} />
            <Stack.Screen name="join" options={{ animation: 'slide_from_right' }} />
            <Stack.Screen name="lobby" options={{ animation: 'slide_from_right' }} />
            <Stack.Screen name="game" options={{ animation: 'fade' }} />
          </Stack>
          <ToastHost />
        </BottomSheetModalProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.canvas },
})
