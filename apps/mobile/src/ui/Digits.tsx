import React from 'react'
import { Text, TextStyle } from 'react-native'

import { fonts, TextVariant, type } from './tokens'

/**
 * Inline mono digits for mixed labels ("Play area · 300 m"). Only the digits
 * and unit use the mono face; surrounding words stay in the sans face.
 */
export function Digits({
  children,
  variant = 'monoSmall',
  style,
}: {
  children: React.ReactNode
  variant?: TextVariant
  style?: TextStyle
}) {
  return <Text style={[type[variant], { fontFamily: fonts.mono }, style]}>{children}</Text>
}
