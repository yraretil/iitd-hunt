import React, { useCallback, useEffect } from 'react'
import { Pressable, StyleProp, StyleSheet, View, ViewStyle } from 'react-native'
import Slider from '@react-native-community/slider'
import * as Haptics from 'expo-haptics'
import Animated, {
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated'

import { Icon } from './Icon'
import { AppText } from './Text'
import { colors, space } from './tokens'

type BaseRowProps = {
  label: string
  help?: string
  disabled?: boolean
  style?: StyleProp<ViewStyle>
  last?: boolean
}

function RowShell({
  label,
  help,
  disabled,
  style,
  last,
  children,
}: BaseRowProps & { children: React.ReactNode }) {
  return (
    <View style={[styles.row, !last && styles.rowBorder, disabled && styles.disabled, style]}>
      <View style={styles.textCol}>
        <AppText variant="label">{label}</AppText>
        {help ? <AppText variant="small" style={styles.help}>{help}</AppText> : null}
      </View>
      {children}
    </View>
  )
}

type StepperRowProps = BaseRowProps & {
  value: number
  min: number
  max: number
  step?: number
  onChange: (value: number) => void
  format?: (value: number) => string
}

/** Numeric setting with large, one-thumb-friendly minus/plus targets. */
export function StepperRow({
  value,
  min,
  max,
  step = 1,
  onChange,
  format,
  disabled,
  ...rest
}: StepperRowProps) {
  const clamp = useCallback(
    (next: number) => {
      const rounded = Math.round(next / step) * step
      onChange(Math.min(max, Math.max(min, Number(rounded.toFixed(4)))))
    },
    [max, min, onChange, step],
  )

  const bump = (delta: number) => {
    void Haptics.selectionAsync()
    clamp(value + delta)
  }

  return (
    <View
      style={[
        styles.stepperRow,
        !rest.last && styles.rowBorder,
        disabled && styles.disabled,
        rest.style,
      ]}
    >
      <View style={styles.stepperHeader}>
        <AppText variant="label" style={styles.stepperLabel}>
          {rest.label}
        </AppText>
        <View style={styles.stepper}>
          <Pressable
            accessibilityLabel={`Decrease ${rest.label}`}
            accessibilityState={{ disabled: disabled || value <= min }}
            disabled={disabled || value <= min}
            onPress={() => bump(-step)}
            hitSlop={6}
            style={[styles.stepButton, value <= min && styles.stepButtonDisabled]}
          >
            <Icon name="minus" size={17} color={colors.ink} />
          </Pressable>
          <AppText variant="mono" numberOfLines={1} style={styles.stepValue}>
            {format ? format(value) : String(value)}
          </AppText>
          <Pressable
            accessibilityLabel={`Increase ${rest.label}`}
            accessibilityState={{ disabled: disabled || value >= max }}
            disabled={disabled || value >= max}
            onPress={() => bump(step)}
            hitSlop={6}
            style={[styles.stepButton, value >= max && styles.stepButtonDisabled]}
          >
            <Icon name="plus" size={17} color={colors.ink} />
          </Pressable>
        </View>
      </View>
      {rest.help ? (
        <AppText variant="small" style={styles.help}>
          {rest.help}
        </AppText>
      ) : null}
    </View>
  )
}

type SliderRowProps = BaseRowProps & {
  value: number
  min: number
  max: number
  step?: number
  onChange: (value: number) => void
  onChangeEnd?: (value: number) => void
  format: (value: number) => string
}

/** Continuous setting; the live value stays in tabular mono digits. */
export function SliderRow({
  value,
  min,
  max,
  step = 1,
  onChange,
  onChangeEnd,
  format,
  disabled,
  ...rest
}: SliderRowProps) {
  return (
    <View
      style={[
        styles.sliderRow,
        !rest.last && styles.rowBorder,
        disabled && styles.disabled,
        rest.style,
      ]}
    >
      <View style={styles.sliderHeader}>
        <AppText variant="label">{rest.label}</AppText>
        <AppText variant="mono" style={styles.sliderValue}>
          {format(value)}
        </AppText>
      </View>
      {rest.help ? (
        <AppText variant="small" style={styles.help}>
          {rest.help}
        </AppText>
      ) : null}
      <Slider
        style={styles.slider}
        minimumValue={min}
        maximumValue={max}
        step={step}
        value={value}
        disabled={disabled}
        onValueChange={onChange}
        onSlidingComplete={(next) => {
          void Haptics.selectionAsync()
          onChangeEnd?.(next)
        }}
        minimumTrackTintColor={colors.ink}
        maximumTrackTintColor={colors.lineStrong}
        thumbTintColor={colors.ink}
      />
    </View>
  )
}

type ToggleRowProps = BaseRowProps & {
  value: boolean
  onChange: (value: boolean) => void
}

export function ToggleRow({ value, onChange, disabled, ...rest }: ToggleRowProps) {
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled }}
      disabled={disabled}
      onPress={() => {
        if (disabled) return
        void Haptics.selectionAsync()
        onChange(!value)
      }}
    >
      <RowShell {...rest} disabled={disabled}>
        <Toggle value={value} />
      </RowShell>
    </Pressable>
  )
}

export function Toggle({ value }: { value: boolean }) {
  const progress = useSharedValue(value ? 1 : 0)

  useEffect(() => {
    progress.value = withTiming(value ? 1 : 0, { duration: 180 })
  }, [progress, value])

  const trackStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(progress.value, [0, 1], [colors.lineStrong, colors.ink]),
  }))
  const knobStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: progress.value * 18 }],
  }))

  return (
    <Animated.View style={[styles.track, trackStyle]}>
      <Animated.View style={[styles.knob, knobStyle]} />
    </Animated.View>
  )
}

export function SectionHeader({
  title,
  help,
  right,
  style,
}: {
  title: string
  help?: string
  right?: React.ReactNode
  style?: StyleProp<ViewStyle>
}) {
  return (
    <View style={[styles.section, style]}>
      <View style={styles.sectionText}>
        <AppText variant="heading">{title}</AppText>
        {help ? <AppText variant="small">{help}</AppText> : null}
      </View>
      {right}
    </View>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
    paddingVertical: space.sm,
    minHeight: 56,
  },
  rowBorder: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  textCol: {
    flex: 1,
    gap: 2,
  },
  help: {
    color: colors.muted,
  },
  disabled: {
    opacity: 0.45,
  },
  stepperRow: {
    paddingVertical: space.sm,
    gap: 2,
  },
  stepperHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
  },
  stepperLabel: {
    flex: 1,
  },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  stepButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepButtonDisabled: {
    opacity: 0.35,
  },
  stepValue: {
    minWidth: 62,
    textAlign: 'center',
    color: colors.ink,
  },
  sliderRow: {
    paddingVertical: space.sm,
    gap: 1,
  },
  sliderHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
  },
  sliderValue: {
    color: colors.ink,
  },
  slider: {
    width: '100%',
    height: 36,
    marginTop: 2,
  },
  track: {
    width: 46,
    height: 28,
    borderRadius: 14,
    padding: 3,
    justifyContent: 'center',
  },
  knob: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: colors.surface,
    shadowColor: '#000',
    shadowOpacity: 0.16,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
    elevation: 2,
  },
  section: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: space.md,
    paddingTop: space.xl,
    paddingBottom: space.xs,
  },
  sectionText: {
    flex: 1,
    gap: 2,
  },
})
