import React, { useCallback, useEffect } from 'react'
import {
  ActivityIndicator,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { router } from 'expo-router'
import * as Haptics from 'expo-haptics'
import type { MyGameSummary } from '@den/shared'

import { useNetStore } from '../src/net/store'
import { formatGameDate, modeName, resultLabel, winnerLabel } from '../src/replay/format'
import { Icon } from '../src/ui/Icon'
import { IconButton } from '../src/ui/IconButton'
import { Pill } from '../src/ui/Pill'
import { AppText } from '../src/ui/Text'
import { colors, layout, radius, shadow, space } from '../src/ui/tokens'

/** Finished games for this device's player. Tap a row to open its replay. */
export default function HistoryScreen() {
  const insets = useSafeAreaInsets()
  const myGames = useNetStore((s) => s.myGames)
  const loading = useNetStore((s) => s.gamesLoading)
  const error = useNetStore((s) => s.gamesError)
  const status = useNetStore((s) => s.status)
  const listGames = useNetStore((s) => s.listMyGames)
  const phase = useNetStore((s) => s.view?.phase)

  useEffect(() => {
    // A code-entry keyboard can still be open if the player deep-linked here.
    Keyboard.dismiss()
    listGames()
  }, [listGames])

  useEffect(() => {
    // Deep links must not drop a player out of a live game; the profile entry
    // is hidden during headstart/hunt for the same reason.
    if (phase === 'headstart' || phase === 'hunt') router.replace('/game')
  }, [phase])

  const openReplay = useCallback((item: MyGameSummary) => {
    router.push(`/replay/${item.gameId}`)
  }, [])

  const back = useCallback(() => {
    if (router.canGoBack()) router.back()
    else router.replace('/home')
  }, [])

  return (
    <View style={styles.root}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <IconButton icon="back" accessibilityLabel="Back" onPress={back} />
        <View style={styles.headerCopy}>
          <AppText variant="title" style={styles.title}>
            Past games
          </AppText>
          <AppText variant="small">
            {myGames === null
              ? 'Loading your games'
              : `${myGames.length} finished ${myGames.length === 1 ? 'game' : 'games'} · last 30 days`}
          </AppText>
        </View>
        <IconButton
          icon="refresh"
          accessibilityLabel="Refresh past games"
          variant="light"
          onPress={listGames}
        />
      </View>

      {status === 'reconnecting' || status === 'connecting' ? (
        <View style={styles.banner}>
          <Icon name="radio" size={15} color={colors.amber} />
          <AppText variant="small">Reconnecting to the server…</AppText>
        </View>
      ) : null}

      {loading && myGames === null ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.ink} />
          <AppText variant="small">Loading your games…</AppText>
        </View>
      ) : null}

      {error ? (
        <View style={styles.center}>
          <View style={styles.emptyIcon}>
            <Icon name="alert" size={24} color={colors.amber} />
          </View>
          <AppText variant="label" align="center">
            {error}
          </AppText>
          <Pill label="Try again" size="sm" variant="secondary" onPress={listGames} />
        </View>
      ) : null}

      {!error && myGames !== null && myGames.length === 0 ? (
        <View style={styles.center}>
          <View style={styles.emptyIcon}>
            <Icon name="route" size={26} color={colors.muted} />
          </View>
          <AppText variant="label" align="center">
            No finished games yet
          </AppText>
          <AppText variant="small" align="center" style={styles.emptyBody}>
            Play a game to the end and its full replay will appear here for 30 days.
          </AppText>
          <Pill
            label="Find a game"
            size="sm"
            variant="primary"
            onPress={() => router.replace('/home')}
          />
        </View>
      ) : null}

      {!error && myGames !== null && myGames.length > 0 ? (
        <ScrollView
          contentContainerStyle={[
            styles.list,
            { paddingBottom: Math.max(insets.bottom, space.md) + space.lg },
          ]}
          showsVerticalScrollIndicator={false}
        >
          {myGames.map((item) => (
            <GameRow key={item.gameId} item={item} onPress={() => openReplay(item)} />
          ))}
          <View style={styles.footer}>
            <Icon name="clock" size={13} color={colors.faint} />
            <AppText variant="small" style={styles.footerText}>
              Replays are private to players of that game and auto-delete after 30 days.
            </AppText>
          </View>
        </ScrollView>
      ) : null}
    </View>
  )
}

/**
 * ListRow-style history card with a two-line meta block. The shared ListRow
 * truncates "Hiders won · 6 players · date" badly next to a result pill, and
 * the date matters here, so this keeps the same tile/title/action rhythm with
 * an extra line instead of losing information.
 */
function GameRow({ item, onPress }: { item: MyGameSummary; onPress: () => void }) {
  const result = item.myResult
  const resultTone =
    result === 'won'
      ? { bg: colors.greenSoft, fg: colors.green }
      : result === 'lost'
        ? { bg: colors.surfaceAlt, fg: colors.muted }
        : { bg: colors.amberSoft, fg: colors.amber }
  const isHider = item.mode === 'hide_seek'
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${modeName(item.mode)}, ${winnerLabel(item.winner)}, ${resultLabel(result)}`}
      onPress={() => {
        void Haptics.selectionAsync()
        onPress()
      }}
      style={({ pressed }) => [styles.card, shadow.soft, pressed && styles.pressed]}
    >
      <View
        style={[
          styles.tile,
          { backgroundColor: isHider ? colors.coralSoft : colors.cyanSoft },
        ]}
      >
        <Icon
          name={isHider ? 'lock' : 'navigation'}
          size={21}
          color={isHider ? colors.coralDark : colors.cyan}
        />
      </View>
      <View style={styles.cardCopy}>
        <AppText variant="label" numberOfLines={1}>
          {modeName(item.mode)}
        </AppText>
        <AppText variant="small" numberOfLines={1} style={styles.cardMeta}>
          {winnerLabel(item.winner)} · {item.players.length}{' '}
          {item.players.length === 1 ? 'player' : 'players'}
        </AppText>
        <AppText variant="small" numberOfLines={1} style={styles.cardDate}>
          {formatGameDate(item.endedAt)}
        </AppText>
      </View>
      <View style={[styles.resultPill, { backgroundColor: resultTone.bg }]}>
        <AppText variant="small" style={[styles.resultText, { color: resultTone.fg }]}>
          {resultLabel(result)}
        </AppText>
      </View>
      <Icon name="chevronRight" size={17} color={colors.faint} />
    </Pressable>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.canvas },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: layout.screenPadding,
    paddingBottom: space.md,
  },
  headerCopy: { flex: 1, gap: 1 },
  title: { fontSize: 25, lineHeight: 30 },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    marginHorizontal: layout.screenPadding,
    marginBottom: space.xs,
    paddingHorizontal: 12,
    height: 34,
    borderRadius: radius.full,
    backgroundColor: colors.amberSoft,
  },
  list: {
    paddingHorizontal: layout.screenPadding,
    paddingTop: space.xxs,
    gap: space.xs,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    paddingHorizontal: space.xxl,
    paddingBottom: 80,
  },
  emptyIcon: {
    width: 58,
    height: 58,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: space.xxs,
  },
  emptyBody: { maxWidth: 300, marginBottom: space.xs },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: 78,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
  },
  pressed: {
    opacity: 0.65,
  },
  tile: {
    width: 44,
    height: 44,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardCopy: {
    flex: 1,
    gap: 0,
  },
  cardMeta: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 16,
  },
  cardDate: {
    color: colors.faint,
    fontSize: 12,
    lineHeight: 16,
  },
  resultPill: {
    height: 26,
    paddingHorizontal: 10,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resultText: { fontSize: 12, lineHeight: 15, fontWeight: '600' },
  footer: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    paddingHorizontal: space.xs,
    paddingTop: space.md,
  },
  footerText: { flex: 1, fontSize: 12, lineHeight: 16, color: colors.faint },
})
