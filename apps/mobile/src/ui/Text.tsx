import React from 'react'
import { Text, TextProps, StyleSheet, View } from 'react-native'

import { colors, TextVariant, type } from './tokens'

export type AppTextProps = TextProps & {
  variant?: TextVariant
  color?: string
  align?: 'left' | 'center' | 'right'
}

/** Text with a token variant. Keeps every size at 13sp or above. */
export function AppText({ variant = 'body', color, align, style, ...rest }: AppTextProps) {
  return (
    <Text
      style={[type[variant], color ? { color } : null, align ? { textAlign: align } : null, style]}
      {...rest}
    />
  )
}

export const Divider = ({ inset = 0 }: { inset?: number }) => (
  <View style={[styles.divider, { marginLeft: inset }]} />
)

const styles = StyleSheet.create({
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.line,
  },
})
