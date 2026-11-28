import React, { useEffect } from 'react'
import { StyleSheet, View } from 'react-native'
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated'

import { AppText } from './Text'
import { colors, radius, shadow } from './tokens'

/**
 * Always rendered while a game is sharing the phone's location. Deliberately
 * plain-language and persistent, per the privacy requirement.
 */
export function LocationSharingIndicator({
  active,
  label = 'Sharing location',
  compact = false,
}: {
  active: boolean
  label?: string
  compact?: boolean
}) {
  const pulse = useSharedValue(1)

  useEffect(() => {
    if (!active) {
      cancelAnimation(pulse)
      return
    }
    pulse.value = withRepeat(
      withSequence(withTiming(0.25, { duration: 900 }), withTiming(1, { duration: 900 })),
      -1,
      false,
    )
    return () => cancelAnimation(pulse)
  }, [active, pulse])

  const dotStyle = useAnimatedStyle(() => ({ opacity: pulse.value }))

  if (!active) return null

  return (
    <View style={[styles.pill, compact && styles.compact, shadow.soft]}>
      <Animated.View style={[styles.dot, dotStyle]} />
      <AppText variant="small" style={styles.label} numberOfLines={1}>
        {label}
      </AppText>
    </View>
  )
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    alignSelf: 'flex-start',
    paddingHorizontal: 12,
    height: 32,
    borderRadius: radius.full,
    backgroundColor: colors.surface,
  },
  compact: {
    height: 28,
    paddingHorizontal: 10,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.coral,
  },
  label: {
    color: colors.ink,
    fontWeight: '600',
  },
})
