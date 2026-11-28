import React, { useCallback } from 'react'
import { Pressable, ScrollView, StyleProp, StyleSheet, View, ViewStyle } from 'react-native'
import * as Haptics from 'expo-haptics'

import { Icon, IconName } from './Icon'
import { AppText } from './Text'
import { colors, radius, shadow, space } from './tokens'

export type SegmentOption<T extends string> = {
  value: T
  label: string
  icon?: IconName
}

type SegmentedProps<T extends string> = {
  options: readonly SegmentOption<T>[]
  value: T
  onChange: (value: T) => void
  disabled?: boolean
  style?: StyleProp<ViewStyle>
}

/** Two or three mutually exclusive choices in a soft track. */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  disabled = false,
  style,
}: SegmentedProps<T>) {
  return (
    <View style={[styles.track, disabled && styles.disabled, style]}>
      {options.map((option) => {
        const selected = option.value === value
        return (
          <Pressable
            key={option.value}
            accessibilityRole="button"
            accessibilityState={{ selected, disabled }}
            disabled={disabled}
            onPress={() => {
              if (selected) return
              void Haptics.selectionAsync()
              onChange(option.value)
            }}
            style={[styles.segment, selected && styles.segmentSelected]}
          >
            {option.icon ? (
              <Icon
                name={option.icon}
                size={16}
                color={selected ? colors.white : colors.muted}
              />
            ) : null}
            <AppText
              variant="small"
              numberOfLines={1}
              style={[styles.segmentLabel, selected && styles.segmentLabelSelected]}
            >
              {option.label}
            </AppText>
          </Pressable>
        )
      })}
    </View>
  )
}

type PillTabsProps<T extends string> = {
  options: readonly SegmentOption<T>[]
  value: T | null
  onChange: (value: T) => void
  style?: StyleProp<ViewStyle>
}

/** Scrollable preset chips; selected chip goes near-black like the references. */
export function PillTabs<T extends string>({ options, value, onChange, style }: PillTabsProps<T>) {
  const handle = useCallback(
    (next: T) => {
      if (next === value) return
      void Haptics.selectionAsync()
      onChange(next)
    },
    [onChange, value],
  )

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={[styles.tabs, style]}
    >
      {options.map((option) => {
        const selected = option.value === value
        return (
          <Pressable
            key={option.value}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            onPress={() => handle(option.value)}
            style={[styles.tab, selected ? styles.tabSelected : shadow.soft]}
          >
            {option.icon ? (
              <Icon name={option.icon} size={16} color={selected ? colors.white : colors.ink} />
            ) : null}
            <AppText
              variant="small"
              style={[styles.tabLabel, selected && styles.tabLabelSelected]}
            >
              {option.label}
            </AppText>
          </Pressable>
        )
      })}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  track: {
    flexDirection: 'row',
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.full,
    padding: 4,
    gap: 4,
  },
  disabled: {
    opacity: 0.45,
  },
  segment: {
    flex: 1,
    minHeight: 38,
    borderRadius: radius.full,
    paddingHorizontal: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  segmentSelected: {
    backgroundColor: colors.ink,
  },
  segmentLabel: {
    color: colors.muted,
    fontWeight: '600',
  },
  segmentLabelSelected: {
    color: colors.white,
  },
  tabs: {
    flexDirection: 'row',
    gap: 8,
    paddingVertical: 2,
  },
  tab: {
    height: 38,
    paddingHorizontal: 16,
    borderRadius: radius.full,
    backgroundColor: colors.surface,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
  },
  tabSelected: {
    backgroundColor: colors.ink,
    borderColor: colors.ink,
  },
  tabLabel: {
    color: colors.inkSoft,
    fontWeight: '600',
  },
  tabLabelSelected: {
    color: colors.white,
  },
})
