import React, { useCallback } from 'react'
import { Pressable, StyleProp, StyleSheet, View, ViewStyle } from 'react-native'
import * as Haptics from 'expo-haptics'
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated'

import { Icon, IconName } from './Icon'
import { colors, shadow } from './tokens'

type IconButtonVariant = 'light' | 'dark' | 'ghost' | 'accentCoral' | 'accentCyan'
type IconButtonSize = 'sm' | 'md' | 'lg'

export type IconButtonProps = {
  icon: IconName
  onPress?: () => void
  variant?: IconButtonVariant
  size?: IconButtonSize
  disabled?: boolean
  accessibilityLabel: string
  style?: StyleProp<ViewStyle>
  badge?: boolean
}

const sizes: Record<IconButtonSize, number> = { sm: 38, md: 48, lg: 56 }
const iconSizes: Record<IconButtonSize, number> = { sm: 18, md: 21, lg: 24 }

function palette(variant: IconButtonVariant) {
  switch (variant) {
    case 'light':
      return { bg: colors.surface, fg: colors.ink, shadowed: true }
    case 'dark':
      return { bg: colors.ink, fg: colors.white, shadowed: true }
    case 'ghost':
      return { bg: 'rgba(255,255,255,0.72)', fg: colors.ink, shadowed: false }
    case 'accentCoral':
      return { bg: colors.coral, fg: colors.white, shadowed: true }
    case 'accentCyan':
      return { bg: colors.cyan, fg: colors.white, shadowed: true }
  }
}

/** Round floating map/header control. */
export function IconButton({
  icon,
  onPress,
  variant = 'light',
  size = 'md',
  disabled = false,
  accessibilityLabel,
  style,
  badge = false,
}: IconButtonProps) {
  const scale = useSharedValue(1)
  const values = palette(variant)
  const dimension = sizes[size]

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }))

  const handlePress = useCallback(() => {
    if (disabled) return
    void Haptics.selectionAsync()
    onPress?.()
  }, [disabled, onPress])

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={handlePress}
      onPressIn={() => {
        scale.value = withSpring(0.92, { damping: 18, stiffness: 400 })
      }}
      onPressOut={() => {
        scale.value = withSpring(1, { damping: 18, stiffness: 400 })
      }}
      style={style}
    >
      <Animated.View
        style={[
          styles.base,
          {
            width: dimension,
            height: dimension,
            borderRadius: dimension / 2,
            backgroundColor: values.bg,
            opacity: disabled ? 0.4 : 1,
          },
          values.shadowed && shadow.floating,
          animatedStyle,
        ]}
      >
        <Icon name={icon} size={iconSizes[size]} color={values.fg} />
        {badge ? <View style={styles.badge} /> : null}
      </Animated.View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  base: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  badge: {
    position: 'absolute',
    top: 9,
    right: 10,
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: colors.coral,
    borderWidth: 1.5,
    borderColor: colors.white,
  },
})
