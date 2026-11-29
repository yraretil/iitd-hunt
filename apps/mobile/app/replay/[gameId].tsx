import React, { useEffect } from 'react'
import { ActivityIndicator, Keyboard, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { router, useLocalSearchParams } from 'expo-router'

import { useNetStore } from '../../src/net/store'
import { ReplayViewer } from '../../src/replay/Viewer'
import { Icon } from '../../src/ui/Icon'
import { IconButton } from '../../src/ui/IconButton'
import { Pill } from '../../src/ui/Pill'
import { AppText } from '../../src/ui/Text'
import { colors, radius, shadow, space } from '../../src/ui/tokens'

/** Route wrapper: loads one replay over the shared socket, then shows the viewer. */
export default function ReplayScreen() {
  const insets = useSafeAreaInsets()
  const params = useLocalSearchParams<{ gameId?: string | string[] }>()
  const gameId = Array.isArray(params.gameId) ? params.gameId[0] : params.gameId
  const replay = useNetStore((s) => s.replay)
  const loading = useNetStore((s) => s.replayLoading)
  const error = useNetStore((s) => s.replayError)
  const status = useNetStore((s) => s.status)
  const loadReplay = useNetStore((s) => s.loadReplay)
  const clearReplay = useNetStore((s) => s.clearReplay)

  useEffect(() => {
    Keyboard.dismiss()
    if (gameId) loadReplay(gameId)
    return clearReplay
  }, [clearReplay, gameId, loadReplay])

  const back = () => {
    if (router.canGoBack()) router.back()
    else router.replace('/history')
  }

  const ready = replay !== null && gameId !== undefined && replay.gameId === gameId

  if (ready && replay) {
    return <ReplayViewer key={replay.gameId} doc={replay} />
  }

  return (
    <View style={[styles.root, { paddingTop: insets.top + 8 }]}>
      <View style={styles.header}>
        <IconButton icon="back" accessibilityLabel="Back" onPress={back} />
      </View>
      <View style={styles.center}>
        <View style={[styles.card, shadow.floating]}>
          <View style={[styles.iconTile, { backgroundColor: error ? colors.amberSoft : colors.cyanSoft }]}>
            <Icon
              name={error ? 'alert' : 'route'}
              size={28}
              color={error ? colors.amber : colors.cyan}
            />
          </View>
          <AppText variant="heading" align="center">
            {error ? 'Replay unavailable' : 'Loading replay'}
          </AppText>
          <AppText variant="small" align="center" style={styles.body}>
            {error
              ? error
              : status === 'connecting' || status === 'reconnecting'
                ? 'Connecting to the server…'
                : 'Fetching the full paths, events and zone history.'}
          </AppText>
          {error ? (
            <Pill
              label="Try again"
              size="sm"
              variant="primary"
              onPress={() => {
                if (gameId) loadReplay(gameId)
              }}
            />
          ) : (
            <ActivityIndicator color={colors.ink} style={styles.spinner} />
          )}
        </View>
        <AppText variant="small" style={styles.hint}>
          {loading ? 'Every player in this game can watch it for 30 days.' : ''}
        </AppText>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.canvas },
  header: {
    paddingHorizontal: space.sm,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.xl,
    paddingBottom: 80,
  },
  card: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: space.xl,
    alignItems: 'center',
    gap: space.sm,
  },
  iconTile: {
    width: 62,
    height: 62,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: space.xxs,
  },
  body: {
    maxWidth: 260,
    marginBottom: space.xxs,
  },
  spinner: { marginTop: space.xs },
  hint: {
    marginTop: space.md,
    color: colors.faint,
    textAlign: 'center',
    minHeight: 18,
  },
})
