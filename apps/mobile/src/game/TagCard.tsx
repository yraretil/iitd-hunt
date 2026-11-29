import React from 'react'
import { StyleSheet, View } from 'react-native'

import { Icon } from '../ui/Icon'
import { Pill } from '../ui/Pill'
import { AppText } from '../ui/Text'
import { colors, radius, shadow, space } from '../ui/tokens'
import { formatClock } from '../util/format'

/**
 * Full-width decision card shown to a tagged hider. It deliberately replaces
 * the primary action so there is exactly one thing to decide at a time.
 */
export function TagCard({
  byName,
  autoConfirmAt,
  now,
  totalMs,
  onConfirm,
  onDispute,
}: {
  byName: string
  autoConfirmAt: number
  now: number
  totalMs: number
  onConfirm: () => void
  onDispute: () => void
}) {
  const remaining = Math.max(0, autoConfirmAt - now)
  const progress = Math.max(0, Math.min(1, remaining / Math.max(1000, totalMs)))

  return (
    <View style={[styles.card, shadow.floating]}>
      <View style={styles.header}>
        <View style={styles.icon}>
          <Icon name="target" size={20} color={colors.coral} />
        </View>
        <View style={styles.copy}>
          <AppText variant="bodyStrong" numberOfLines={1}>
            Tagged by {byName}
          </AppText>
          <AppText variant="small">
            Confirm if they were within reach · auto in {formatClock(remaining)}
          </AppText>
        </View>
        <AppText variant="mono" style={styles.countdown}>
          {formatClock(remaining)}
        </AppText>
      </View>
      <View style={styles.track}>
        <View style={[styles.fill, { width: `${progress * 100}%` }]} />
      </View>
      <View style={styles.actions}>
        <Pill label="Dispute" variant="secondary" onPress={onDispute} style={styles.button} />
        <Pill label="Confirm" variant="accent" tone="coral" icon="check" onPress={onConfirm} style={styles.button} />
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: space.md,
    gap: space.sm,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  icon: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: colors.coralSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  copy: { flex: 1, gap: 1 },
  countdown: { color: colors.coralDark, fontSize: 17 },
  track: {
    height: 3,
    borderRadius: 2,
    backgroundColor: colors.line,
    overflow: 'hidden',
  },
  fill: {
    height: 3,
    borderRadius: 2,
    backgroundColor: colors.coral,
  },
  actions: {
    flexDirection: 'row',
    gap: space.xs,
  },
  button: { flex: 1 },
})
