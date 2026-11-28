import React from 'react'
import { StyleSheet, View } from 'react-native'

import { Icon } from './Icon'
import { AppText } from './Text'
import { colors, radius } from './tokens'

const TINTS = [
  { bg: colors.coralSoft, fg: colors.coralDark },
  { bg: colors.cyanSoft, fg: colors.cyan },
  { bg: colors.greenSoft, fg: colors.green },
  { bg: colors.amberSoft, fg: colors.amber },
  { bg: colors.surfaceAlt, fg: colors.inkSoft },
]

function hashName(name: string): number {
  let hash = 0
  for (let i = 0; i < name.length; i += 1) hash = (hash * 31 + name.charCodeAt(i)) | 0
  return Math.abs(hash)
}

export function initialsFor(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase()
  return `${parts[0]!.charAt(0)}${parts[parts.length - 1]!.charAt(0)}`.toUpperCase()
}

export function Avatar({
  name,
  size = 40,
  isHost = false,
}: {
  name: string
  size?: number
  isHost?: boolean
}) {
  const tint = TINTS[hashName(name) % TINTS.length] ?? TINTS[0]!
  return (
    <View style={{ width: size, height: size }}>
      <View
        style={[
          styles.avatar,
          {
            width: size,
            height: size,
            borderRadius: size / 2,
            backgroundColor: tint.bg,
          },
        ]}
      >
        <AppText
          variant="label"
          style={{ color: tint.fg, fontSize: Math.max(13, Math.round(size * 0.34)) }}
        >
          {initialsFor(name)}
        </AppText>
      </View>
      {isHost ? (
        <View style={styles.host}>
          <Icon name="crown" size={11} color={colors.white} strokeWidth={2.2} />
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  avatar: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  host: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 18,
    height: 18,
    borderRadius: radius.full,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: colors.surface,
  },
})
