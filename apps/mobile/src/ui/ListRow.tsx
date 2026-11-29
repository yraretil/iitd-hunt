import React, { ReactNode } from 'react'
import { Pressable, StyleProp, StyleSheet, View, ViewStyle } from 'react-native'
import * as Haptics from 'expo-haptics'

import { Icon, IconName } from './Icon'
import { AppText } from './Text'
import { colors, radius, shadow, space } from './tokens'

export type ListRowProps = {
  title: string
  subtitle?: string | ReactNode
  icon?: IconName
  iconNode?: ReactNode
  iconBackground?: string
  iconColor?: string
  trailing?: ReactNode
  onPress?: () => void
  chevron?: boolean
  card?: boolean
  disabled?: boolean
  style?: StyleProp<ViewStyle>
  accessory?: ReactNode
}

/** Icon tile + title + muted subtitle + one trailing action. */
export function ListRow({
  title,
  subtitle,
  icon,
  iconNode,
  iconBackground = colors.surfaceAlt,
  iconColor = colors.ink,
  trailing,
  onPress,
  chevron = false,
  card = false,
  disabled = false,
  style,
  accessory,
}: ListRowProps) {
  const content = (
    <View style={[styles.row, card && styles.card, card && shadow.soft, disabled && styles.disabled, style]}>
      <View style={[styles.tile, { backgroundColor: iconBackground }]}>
        {iconNode ?? (icon ? <Icon name={icon} size={21} color={iconColor} /> : null)}
      </View>
      <View style={styles.body}>
        <AppText variant="label" numberOfLines={1}>
          {title}
        </AppText>
        {subtitle ? (
          typeof subtitle === 'string' ? (
            <AppText variant="small" numberOfLines={1} style={styles.subtitle}>
              {subtitle}
            </AppText>
          ) : (
            subtitle
          )
        ) : null}
      </View>
      {accessory}
      {trailing}
      {chevron ? <Icon name="chevronRight" size={18} color={colors.faint} /> : null}
    </View>
  )

  if (!onPress) return content

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        typeof subtitle === 'string' ? `${title}, ${subtitle}` : title
      }
      disabled={disabled}
      onPress={() => {
        void Haptics.selectionAsync()
        onPress()
      }}
      style={({ pressed }) => [pressed && styles.pressed]}
    >
      {content}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 64,
    paddingVertical: 10,
    gap: space.sm,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  pressed: {
    opacity: 0.62,
  },
  disabled: {
    opacity: 0.45,
  },
  tile: {
    width: 44,
    height: 44,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: {
    flex: 1,
    gap: 1,
  },
  subtitle: {
    color: colors.muted,
  },
})
