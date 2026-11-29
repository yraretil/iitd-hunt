import React from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated'
import type { GameWinner } from '@den/shared'

import { Icon } from '../ui/Icon'
import { Digits } from '../ui/Digits'
import { Pill } from '../ui/Pill'
import { AppText } from '../ui/Text'
import { colors, radius, shadow, space } from '../ui/tokens'
import { formatClock, roleLabel } from '../util/format'
import type { PlayerView } from '../net/types'

function resultCopy(view: PlayerView, winner: GameWinner): { title: string; detail: string } {
  const me = view.me
  if (winner === 'aborted') {
    return { title: 'Game ended', detail: 'The host stopped this game' }
  }
  if (winner === 'denners') {
    if (me.role === 'denner') return { title: 'Denners win', detail: 'You caught every hider' }
    if (me.role === 'hider') return { title: 'Denners win', detail: 'Every hider was caught' }
    return { title: 'Denners win', detail: 'Every hider was caught' }
  }
  // Leavers are removed from the roster, so no denner left means they quit.
  const dennersQuit = !view.players.some((p) => p.role === 'denner' && p.status !== 'eliminated')
  if (dennersQuit) {
    return { title: 'Hiders win', detail: 'Denners lost · every denner left the game' }
  }
  if (me.role === 'hider') {
    if (me.status === 'eliminated') return { title: 'Hiders win', detail: 'You were caught, but the hiders survived' }
    return { title: 'Hiders win', detail: 'You made it to the end' }
  }
  if (me.role === 'denner') return { title: 'Hiders win', detail: 'At least one hider survived' }
  return { title: 'Hiders win', detail: 'At least one hider survived' }
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <View style={styles.stat}>
      <AppText variant="mono" style={styles.statValue}>
        {value}
      </AppText>
      <AppText variant="small" style={styles.statLabel}>
        {label}
      </AppText>
    </View>
  )
}

/**
 * Final result surface. Every role, spectators included, can open the finished
 * game's replay; `onWatchReplay` is always wired by the game screen.
 */
export function GameOverCard({
  view,
  winner,
  now,
  startedAt,
  initialHiders,
  onBackHome,
  onWatchReplay,
}: {
  view: PlayerView
  winner: GameWinner
  now: number
  startedAt: number | null
  initialHiders: number
  onBackHome: () => void
  onWatchReplay: () => void
}) {
  const copy = resultCopy(view, winner)
  const won =
    (winner === 'denners' && view.me.role === 'denner') ||
    (winner === 'hiders' && view.me.role === 'hider' && view.me.status !== 'eliminated')
  const accent = won ? colors.cyan : winner === 'aborted' ? colors.ink : colors.coral
  const soft = won ? colors.cyanSoft : winner === 'aborted' ? colors.surfaceAlt : colors.coralSoft
  const elapsed = startedAt === null ? 0 : Math.max(0, now - startedAt)
  const caught = Math.max(0, initialHiders - view.hidersLeft)

  return (
    <Animated.View entering={FadeIn.duration(220)} style={styles.overlay}>
      <Animated.View entering={FadeInDown.duration(260)} style={[styles.card, shadow.floating]}>
        <View style={[styles.icon, { backgroundColor: soft }]}>
          <Icon name={won ? 'crown' : winner === 'aborted' ? 'flag' : 'flag'} size={30} color={accent} />
        </View>
        <AppText variant="title" align="center">
          {copy.title}
        </AppText>
        <AppText variant="body" align="center" style={styles.detail}>
          {copy.detail}
        </AppText>

        <View style={styles.stats}>
          <Stat value={formatClock(elapsed)} label="Played" />
          <Stat value={`${view.hidersLeft}`} label="Hiders left" />
          <Stat value={`${caught}`} label="Caught" />
        </View>

        <View style={styles.roleRow}>
          <View style={[styles.roleDot, { backgroundColor: accent }]} />
          <AppText variant="small">
            You played as {roleLabel(view.me.role).toLowerCase()} ·{' '}
          </AppText>
          <Digits variant="monoSmall">{`${view.players.length}`}</Digits>
          <AppText variant="small"> players</AppText>
        </View>

        <View style={styles.actions}>
          <Pill label="Back home" icon="arrowUpRight" size="lg" fullWidth onPress={onBackHome} />
          <Pill
            label="Watch replay"
            icon="route"
            variant="secondary"
            size="lg"
            fullWidth
            onPress={onWatchReplay}
          />
        </View>
      </Animated.View>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.scrim,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.lg,
  },
  card: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    padding: space.xl,
    alignItems: 'center',
    gap: space.xs,
  },
  icon: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: space.xs,
  },
  detail: { color: colors.muted, textAlign: 'center' },
  stats: {
    flexDirection: 'row',
    alignSelf: 'stretch',
    gap: space.xs,
    paddingTop: space.lg,
  },
  stat: {
    flex: 1,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.sm,
    paddingVertical: 10,
    alignItems: 'center',
    gap: 1,
  },
  statValue: { fontSize: 18 },
  statLabel: { color: colors.muted, fontSize: 12 },
  roleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingTop: space.sm,
  },
  roleDot: { width: 7, height: 7, borderRadius: 4 },
  actions: {
    alignSelf: 'stretch',
    gap: space.xs,
    paddingTop: space.lg,
  },
})
