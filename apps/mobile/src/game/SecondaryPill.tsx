import React from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import * as Haptics from 'expo-haptics'

import { Icon, IconName } from '../ui/Icon'
import { AppText } from '../ui/Text'
import { colors, radius, shadow, withAlpha } from '../ui/tokens'

/**
 * Compact secondary control for the in-game row. `selected` uses the near-black
 * treatment from the references; counts use the mono face only where digits are.
 */
export function SecondaryPill({
  icon,
  label,
  count,
  selected = false,
  disabled = false,
  onPress,
}: {
  icon: IconName
  label: string
  count?: number
  selected?: boolean
  disabled?: boolean
  onPress: () => void
}) {
  const fg = selected ? colors.onInk : colors.ink
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={() => {
        if (disabled) return
        void Haptics.selectionAsync()
        onPress()
      }}
      style={({ pressed }) => [
        styles.pill,
        shadow.soft,
        selected && styles.selected,
        disabled && styles.disabled,
        pressed && styles.pressed,
      ]}
    >
      <Icon name={icon} size={15} color={fg} />
      <AppText variant="small" numberOfLines={1} style={[styles.label, { color: fg }]}>
        {label}
      </AppText>
      {count !== undefined ? (
        <View style={[styles.count, selected && styles.countSelected]}>
          <AppText variant="monoSmall" style={[styles.countText, { color: fg }]}>
            {count}
          </AppText>
        </View>
      ) : null}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  pill: {
    height: 38,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    borderRadius: radius.full,
    backgroundColor: colors.surface,
  },
  selected: { backgroundColor: colors.ink },
  pressed: { opacity: 0.82 },
  disabled: { opacity: 0.45 },
  label: { fontWeight: '600' },
  count: {
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 5,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  countSelected: { backgroundColor: withAlpha(colors.onInk, 0.18) },
  countText: { fontSize: 12, lineHeight: 16 },
})
