import React from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated'
import Svg, { Circle } from 'react-native-svg'
import * as Haptics from 'expo-haptics'

import { Icon } from '../ui/Icon'
import { AppText } from '../ui/Text'
import { colors, fonts, radius, shadow, space, withAlpha } from '../ui/tokens'
import type { PrimaryModel } from './logic'

const TONE: Record<
  PrimaryModel['tone'],
  { bg: string; soft: string; fg: string }
> = {
  coral: { bg: colors.coral, soft: colors.coralSoft, fg: colors.coralDark },
  cyan: { bg: colors.cyan, soft: colors.cyanSoft, fg: colors.cyan },
  ink: { bg: colors.ink, soft: colors.surfaceAlt, fg: colors.ink },
}

function CooldownRing({ progress, color }: { progress: number; color: string }) {
  const size = 26
  const stroke = 3
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  return (
    <Svg width={size} height={size} style={styles.ring}>
      <Circle cx={size / 2} cy={size / 2} r={r} stroke={withAlpha(color, 0.28)} strokeWidth={stroke} fill="none" />
      <Circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        stroke={color}
        strokeWidth={stroke}
        fill="none"
        strokeLinecap="round"
        strokeDasharray={`${Math.max(0.001, progress) * c} ${c}`}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
    </Svg>
  )
}

/** The one strong pill at the bottom of the game screen. */
export function PrimaryAction({
  model,
  onPress,
  reducingMotion,
}: {
  model: PrimaryModel
  onPress: () => void
  reducingMotion?: boolean
}) {
  const scale = useSharedValue(1)
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }))

  if (model.kind === 'status') {
    const tone = TONE[model.tone]
    return (
      <View style={[styles.status, shadow.soft]}>
        <View style={[styles.statusIcon, { backgroundColor: tone.soft }]}>
          <Icon name={model.icon} size={20} color={tone.fg} />
        </View>
        <View style={styles.statusCopy}>
          <AppText variant="bodyStrong" numberOfLines={1} style={styles.statusLabel}>
            {model.label}
          </AppText>
          <AppText variant="small" numberOfLines={1} style={styles.statusDetail}>
            {model.detail}
          </AppText>
        </View>
        <View style={styles.statusMark}>
          <View style={[styles.statusDot, { backgroundColor: tone.fg }]} />
        </View>
      </View>
    )
  }

  const tone = TONE[model.tone]
  const actionFg = model.tone === 'ink' ? colors.onInk : colors.white
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={model.label}
      accessibilityState={{ disabled: !model.enabled }}
      disabled={!model.enabled}
      onPress={() => {
        if (!model.enabled) return
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
        onPress()
      }}
      onPressIn={() => {
        if (!reducingMotion) scale.value = withSpring(0.972, { damping: 18, stiffness: 380 })
      }}
      onPressOut={() => {
        scale.value = withSpring(1, { damping: 18, stiffness: 380 })
      }}
      style={styles.actionWrap}
    >
      <Animated.View
        style={[styles.action, { backgroundColor: tone.bg }, shadow.floating, animatedStyle]}
      >
        <View style={styles.actionIcon}>
          <Icon name={model.icon} size={21} color={actionFg} />
        </View>
        <AppText
          variant="bodyStrong"
          numberOfLines={1}
          style={[styles.actionLabel, { color: actionFg }]}
        >
          {model.label}
        </AppText>
        {model.progress !== undefined ? (
          <CooldownRing progress={model.progress} color={actionFg} />
        ) : (
          <View style={styles.actionSpacer} />
        )}
      </Animated.View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  status: {
    height: 62,
    borderRadius: radius.full,
    backgroundColor: colors.surface,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    gap: 11,
  },
  statusIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusCopy: { flex: 1, gap: 1 },
  statusLabel: { fontSize: 16, letterSpacing: -0.2 },
  statusDetail: { color: colors.muted },
  statusMark: { width: 28, alignItems: 'center' },
  statusDot: { width: 7, height: 7, borderRadius: 4, opacity: 0.65 },
  actionWrap: { alignSelf: 'stretch' },
  action: {
    height: 58,
    borderRadius: radius.full,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    gap: 10,
  },
  actionIcon: { width: 30, alignItems: 'center', justifyContent: 'center' },
  actionLabel: {
    flex: 1,
    fontFamily: fonts.sansMedium,
    fontSize: 17,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  ring: { marginRight: 6 },
  actionSpacer: { width: 32 },
})
