import React from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import Animated, {
  FadeInDown,
  FadeOut,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated'

import type { NoticeEntry, PlayerView } from '../net/types'
import { Icon, IconName } from '../ui/Icon'
import { AppText } from '../ui/Text'
import { colors, radius, shadow, withAlpha } from '../ui/tokens'
import { formatClock } from '../util/format'
import { formatNoticeText } from './noticeCopy'

export type BannerModel = {
  key: string
  title: string
  detail?: string
  tone: string
  icon: IconName
  onPress?: () => void
}

function persistentBanners(
  view: PlayerView,
  now: number,
  openPlayers: () => void,
): BannerModel[] {
  const banners: BannerModel[] = []
  const me = view.me
  if (me.pendingTag) return banners
  if ((view.disputes?.length ?? 0) > 0) {
    const count = view.disputes?.length ?? 0
    banners.push({
      key: 'dispute',
      title: count === 1 ? 'A tag is disputed' : `${count} tags are disputed`,
      detail: 'Open players to rule on it before the timer runs out',
      tone: colors.amber,
      icon: 'alert',
      onPress: openPlayers,
    })
  }
  if (view.phase === 'headstart' && view.paused) {
    banners.push({
      key: 'paused',
      title: 'Countdown paused',
      detail: 'The denner left the count circle',
      tone: colors.coral,
      icon: 'clock',
    })
  }
  if (me.relocatingUntil && me.relocatingUntil > now) {
    banners.push({
      key: 'relocating',
      title: 'Relocating',
      detail: `Lock a new spot · ${formatClock(me.relocatingUntil - now)}`,
      tone: colors.cyan,
      icon: 'swap',
    })
  }
  if (me.frozenUntil && me.frozenUntil > now) {
    banners.push({
      key: 'frozen',
      title: 'Frozen',
      detail: `Stay inside the circle · ${formatClock(me.frozenUntil - now)}`,
      tone: colors.coral,
      icon: 'lock',
    })
  }
  if (me.outsideWarningUntil && me.outsideWarningUntil > now) {
    banners.push({
      key: 'outside',
      title: 'Outside the zone',
      detail: `Get back in · ${formatClock(me.outsideWarningUntil - now)}`,
      tone: colors.danger,
      icon: 'alert',
    })
  }
  if (me.protectedUntil && me.protectedUntil > now) {
    banners.push({
      key: 'protected',
      title: 'Protected',
      detail: `You cannot be tagged · ${formatClock(me.protectedUntil - now)}`,
      tone: colors.cyan,
      icon: 'shield',
    })
  }
  return banners
}

function recentBanners(notices: NoticeEntry[], openPlayers: () => void): BannerModel[] {
  const cutoff = Date.now() - 4800
  const out: BannerModel[] = []
  for (const entry of notices) {
    if (entry.at < cutoff) continue
    const copy = formatNoticeText(entry.notice)
    if (!copy) continue
    out.push({
      key: `notice-${entry.id}`,
      title: copy.title,
      detail: copy.detail,
      tone: copy.tone,
      icon: copy.icon,
      onPress: entry.notice.type === 'dispute' ? openPlayers : undefined,
    })
  }
  return out.slice(-2)
}

export function BannerCard({ banner }: { banner: BannerModel }) {
  const inner = (
    <>
      <View style={[styles.rail, { backgroundColor: banner.tone }]} />
      <Icon name={banner.icon} size={17} color={banner.tone} />
      <View style={styles.copy}>
        <AppText variant="small" numberOfLines={1} style={styles.title}>
          {banner.title}
        </AppText>
        {banner.detail ? (
          <AppText variant="small" numberOfLines={2} style={styles.detail}>
            {banner.detail}
          </AppText>
        ) : null}
      </View>
      {banner.onPress ? <Icon name="chevronRight" size={16} color={colors.faint} /> : null}
    </>
  )
  return (
    <Animated.View entering={FadeInDown.duration(180)} exiting={FadeOut.duration(160)}>
      {banner.onPress ? (
        <Pressable accessibilityRole="button" onPress={banner.onPress} style={[styles.banner, shadow.soft]}>
          {inner}
        </Pressable>
      ) : (
        <View style={[styles.banner, shadow.soft]}>{inner}</View>
      )}
    </Animated.View>
  )
}

/**
 * Top-of-screen in-game messages: persistent state first (pause, relocation,
 * freeze, outside warning) then the last two transient notices. The global
 * toast is suppressed during a game so this is the single visual channel.
 */
export function GameBanners({
  view,
  notices,
  now,
  onOpenPlayers,
}: {
  view: PlayerView
  notices: NoticeEntry[]
  now: number
  onOpenPlayers: () => void
}) {
  const banners = [
    ...persistentBanners(view, now, onOpenPlayers),
    ...recentBanners(notices, onOpenPlayers),
  ].slice(0, 3)
  if (banners.length === 0) return null
  return (
    <View pointerEvents="box-none" style={styles.stack}>
      {banners.map((banner) => (
        <BannerCard key={banner.key} banner={banner} />
      ))}
    </View>
  )
}

/** A red edge pulse while outside the zone; deliberately hard to miss. */
export function OutsidePulse() {
  const opacity = useSharedValue(0.4)

  React.useEffect(() => {
    opacity.value = withRepeat(
      withSequence(withTiming(0.95, { duration: 640 }), withTiming(0.35, { duration: 640 })),
      -1,
      false,
    )
    return () => cancelAnimation(opacity)
  }, [opacity])

  const style = useAnimatedStyle(() => ({ opacity: opacity.value }))

  return <Animated.View pointerEvents="none" style={[styles.pulse, style]} />
}

const styles = StyleSheet.create({
  stack: {
    gap: 6,
    alignItems: 'flex-start',
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: colors.surface,
    borderRadius: radius.sm,
    paddingRight: 12,
    paddingVertical: 8,
    paddingLeft: 10,
    maxWidth: 340,
    overflow: 'hidden',
  },
  rail: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: 3,
  },
  copy: { flexShrink: 1, gap: 0 },
  title: { color: colors.ink, fontWeight: '700' },
  detail: { color: colors.muted, lineHeight: 16 },
  pulse: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    borderWidth: 3,
    borderColor: withAlpha(colors.danger, 0.55),
    borderRadius: 2,
  },
})
