import React, { ReactNode, useCallback } from 'react'
import {
  ActivityIndicator,
  Pressable,
  StyleProp,
  StyleSheet,
  TextStyle,
  View,
  ViewStyle,
} from 'react-native'
import * as Haptics from 'expo-haptics'
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated'

import { Icon, IconName } from './Icon'
import { AppText } from './Text'
import { colors, fonts, layout, radius, shadow } from './tokens'

type Variant = 'primary' | 'secondary' | 'ghost' | 'accent' | 'danger'
type Tone = 'coral' | 'cyan' | 'ink'
type Size = 'sm' | 'md' | 'lg'

export type PillProps = {
  label?: string
  children?: ReactNode
  onPress?: () => void
  variant?: Variant
  tone?: Tone
  size?: Size
  icon?: IconName | ReactNode
  iconPosition?: 'left' | 'right'
  disabled?: boolean
  loading?: boolean
  fullWidth?: boolean
  haptic?: boolean
  style?: StyleProp<ViewStyle>
  textStyle?: StyleProp<TextStyle>
  accessibilityLabel?: string
}

const heights: Record<Size, number> = {
  sm: layout.pillHeightSm,
  md: layout.pillHeightMd,
  lg: layout.pillHeightLg,
}
const paddings: Record<Size, number> = { sm: 14, md: 20, lg: 24 }
const fontSizes: Record<Size, number> = { sm: 14, md: 15, lg: 16 }

const toneBg: Record<Tone, string> = {
  coral: colors.coral,
  cyan: colors.cyan,
  ink: colors.ink,
}

function palette(variant: Variant, tone: Tone) {
  switch (variant) {
    case 'primary':
      return { bg: colors.ink, fg: colors.onInk, border: 'transparent' }
    case 'secondary':
      return { bg: colors.surface, fg: colors.ink, border: 'transparent' }
    case 'ghost':
      return { bg: 'transparent', fg: colors.ink, border: 'transparent' }
    case 'accent':
      return {
        bg: toneBg[tone],
        fg: tone === 'ink' ? colors.onInk : colors.white,
        border: 'transparent',
      }
    case 'danger':
      return { bg: colors.dangerSoft, fg: colors.danger, border: 'transparent' }
  }
}

/** The primary rounded action used everywhere. Springy press, light haptic. */
export function Pill({
  label,
  children,
  onPress,
  variant = 'primary',
  tone = 'ink',
  size = 'md',
  icon,
  iconPosition = 'left',
  disabled = false,
  loading = false,
  fullWidth = false,
  haptic = true,
  style,
  textStyle,
  accessibilityLabel,
}: PillProps) {
  const scale = useSharedValue(1)
  const paletteValues = palette(variant, tone)

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }))

  const handlePressIn = useCallback(() => {
    scale.value = withSpring(0.965, { damping: 18, stiffness: 380 })
  }, [scale])

  const handlePressOut = useCallback(() => {
    scale.value = withSpring(1, { damping: 18, stiffness: 380 })
  }, [scale])

  const handlePress = useCallback(() => {
    if (disabled || loading) return
    if (haptic) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
    onPress?.()
  }, [disabled, haptic, loading, onPress])

  const iconColor = paletteValues.fg
  const iconNode =
    typeof icon === 'string' ? (
      <Icon name={icon as IconName} size={size === 'sm' ? 16 : 19} color={iconColor} />
    ) : (
      icon
    )

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: disabled || loading, busy: loading }}
      onPress={handlePress}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      disabled={disabled || loading}
      style={[fullWidth && styles.fullWidth, style]}
    >
      <Animated.View
        style={[
          styles.base,
          {
            height: heights[size],
            paddingHorizontal: paddings[size],
            backgroundColor: paletteValues.bg,
            borderColor: paletteValues.border,
            opacity: disabled ? 0.42 : 1,
          },
          variant !== 'ghost' && variant !== 'danger' && shadow.floating,
          variant === 'secondary' && shadow.soft,
          animatedStyle,
        ]}
      >
        {loading ? (
          <ActivityIndicator size="small" color={paletteValues.fg} />
        ) : (
          <>
            {iconNode && iconPosition === 'left' ? <View style={styles.icon}>{iconNode}</View> : null}
            {label ? (
              <AppText
                variant="label"
                numberOfLines={1}
                style={[
                  styles.label,
                  { color: paletteValues.fg, fontSize: fontSizes[size] },
                  textStyle,
                ]}
              >
                {label}
              </AppText>
            ) : null}
            {children}
            {iconNode && iconPosition === 'right' ? <View style={styles.icon}>{iconNode}</View> : null}
          </>
        )}
      </Animated.View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  base: {
    borderRadius: radius.full,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  label: {
    fontFamily: fonts.sansMedium,
    fontWeight: '600',
    letterSpacing: -0.1,
  },
  icon: {
    marginHorizontal: 4,
  },
  fullWidth: {
    alignSelf: 'stretch',
  },
})
