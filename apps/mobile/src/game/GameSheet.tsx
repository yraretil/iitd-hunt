import React, { useMemo, useState } from 'react'
import { Alert, Pressable, StyleSheet, View } from 'react-native'
import type { HostAction } from '@den/shared'

import type { FlagKind, NoticeEntry, PlayerView } from '../net/types'
import { Avatar } from '../ui/Avatar'
import { Digits } from '../ui/Digits'
import { Icon } from '../ui/Icon'
import { IconButton } from '../ui/IconButton'
import { Pill } from '../ui/Pill'
import { AppText } from '../ui/Text'
import { colors, radius, space } from '../ui/tokens'
import { formatClock, formatDuration, modeLabel, roleLabel } from '../util/format'

const FLAG_LABEL: Record<FlagKind, string> = {
  location_off: 'Location off',
  mock_location: 'Mock location',
  speed: 'Impossible speed',
  left_count_circle: 'Left count circle',
  left_freeze_circle: 'Left freeze circle',
  low_accuracy: 'Weak GPS',
}

function roleColor(role: PlayerView['me']['role']): string {
  return role === 'denner' ? colors.coral : role === 'hider' ? colors.cyan : colors.faint
}

function SettingRow({
  label,
  value,
  last = false,
}: {
  label: string
  value: React.ReactNode
  last?: boolean
}) {
  return (
    <View style={[styles.settingRow, !last && styles.rowBorder]}>
      <AppText variant="small" style={styles.settingLabel}>
        {label}
      </AppText>
      <View style={styles.settingValueWrap}>
        {typeof value === 'string' ? (
          <AppText variant="small" numberOfLines={1} style={styles.settingValue}>
            {value}
          </AppText>
        ) : (
          value
        )}
      </View>
    </View>
  )
}

function SettingsReadOnly({ view }: { view: PlayerView }) {
  const s = view.settings
  return (
    <View style={styles.section}>
      <View style={styles.sectionHead}>
        <AppText variant="heading">Rules</AppText>
        <AppText variant="small">Fixed once the game starts</AppText>
      </View>
      <SettingRow label="Mode" value={modeLabel(s.mode)} />
      {s.playArea ? (
        <SettingRow
          label="Play area"
          value={<Digits>{`${Math.round(s.playArea.radius)} m`}</Digits>}
        />
      ) : null}
      <SettingRow label="Headstart" value={<Digits>{formatDuration(s.headstartSec)}</Digits>} />
      <SettingRow label="Time limit" value={<Digits>{formatDuration(s.timeLimitSec)}</Digits>} />
      {s.mode === 'hide_seek' ? (
        <>
          <SettingRow label="Hide circle" value={<Digits>{`${s.hideRadius} m`}</Digits>} />
          <SettingRow label="Blob radius" value={<Digits>{`${s.blobRadius} m`}</Digits>} />
          <SettingRow label="Relocations" value={<Digits>{`${s.relocations}`}</Digits>} />
        </>
      ) : null}
      <SettingRow label="Decoys" value={<Digits>{`${s.decoys}`}</Digits>} />
      <SettingRow
        label="Compass"
        value={s.compass.enabled ? (s.compass.arrow ? 'Bands + arrow' : 'Bands only') : 'Off'}
      />
      <SettingRow label="Tag radius" value={<Digits>{`${s.tagRadius} m`}</Digits>} />
      <SettingRow label="Zombie mode" value={s.zombie ? 'On' : 'Off'} />
      <SettingRow label="Shrinking zone" value={s.shrink.enabled ? 'On' : 'Off'} last={!s.shrink.enabled} />
      {s.shrink.enabled ? (
        <>
          <SettingRow label="Zone phases" value={<Digits>{`${s.shrink.phases}`}</Digits>} />
          <SettingRow
            label="Shrink every"
            value={<Digits>{formatDuration(s.shrink.intervalSec)}</Digits>}
            last
          />
        </>
      ) : null}
    </View>
  )
}

/**
 * In-game player sheet: every role, status and fair-play flag, the host's live
 * controls, and a read-only view of the rules. No hidden debug surfaces.
 */
export function GameSheet({
  view,
  now,
  playerId,
  notices,
  onHost,
  onLeave,
  onClose,
}: {
  view: PlayerView
  now: number
  playerId: string | null
  notices: NoticeEntry[]
  onHost: (action: HostAction) => void
  onLeave: () => void
  onClose: () => void
}) {
  const isHost = view.players.find((player) => player.id === playerId)?.isHost ?? false
  const [resolvedTags, setResolvedTags] = useState<string[]>([])

  const disputes = useMemo(() => {
    const seen: string[] = []
    return notices
      .filter((entry) => entry.notice.type === 'dispute')
      .filter((entry) => {
        const tagId = entry.notice.type === 'dispute' ? entry.notice.tagId : ''
        if (seen.includes(tagId) || resolvedTags.includes(tagId)) return false
        seen.push(tagId)
        return true
      })
      .map((entry) => entry.notice as Extract<NoticeEntry['notice'], { type: 'dispute' }>)
  }, [notices, resolvedTags])

  const resolve = (tagId: string, upheld: boolean) => {
    setResolvedTags((current) => [...current, tagId])
    onHost({ kind: 'resolve_dispute', tagId, upheld })
  }

  const endGame = () => {
    Alert.alert('End this game?', 'Every player stops playing and the result is recorded as aborted.', [
      { text: 'Keep playing', style: 'cancel' },
      { text: 'End game', style: 'destructive', onPress: () => onHost({ kind: 'end_game' }) },
    ])
  }

  const kick = (id: string, name: string) => {
    Alert.alert(`Remove ${name}?`, 'They leave the game immediately. Their location sharing stops.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => onHost({ kind: 'kick', target: id }) },
    ])
  }

  return (
    <View>
      <View style={styles.header}>
        <View style={styles.headerCopy}>
          <AppText variant="heading">Players</AppText>
          <View style={styles.headerSubRow}>
            <Digits variant="monoSmall">{`${view.hidersLeft}`}</Digits>
            <AppText variant="small" numberOfLines={1}>
              {' '}
              {view.hidersLeft === 1 ? 'hider' : 'hiders'} left ·{' '}
              {view.phase === 'hunt' ? 'hunt' : view.phase === 'headstart' ? 'headstart' : 'game over'}
            </AppText>
          </View>
        </View>
        <View style={[styles.roleBadge, { backgroundColor: roleColor(view.me.role) === colors.coral ? colors.coralSoft : roleColor(view.me.role) === colors.cyan ? colors.cyanSoft : colors.surfaceAlt }]}>
          <View style={[styles.dot, { backgroundColor: roleColor(view.me.role) }]} />
          <AppText variant="small" style={[styles.roleBadgeText, { color: roleColor(view.me.role) }]}>
            {roleLabel(view.me.role)}
          </AppText>
        </View>
        <IconButton
          icon="close"
          accessibilityLabel="Close players"
          variant="ghost"
          size="sm"
          onPress={onClose}
        />
      </View>

      {view.players.map((player) => {
        const isMe = player.id === playerId
        const accent = roleColor(player.role)
        return (
          <View key={player.id} style={[styles.playerRow, styles.rowBorder]}>
            <Avatar name={player.name} size={40} isHost={player.isHost} />
            <View style={styles.playerCopy}>
              <AppText variant="label" numberOfLines={1}>
                {player.name}
                {isMe ? ' (you)' : ''}
              </AppText>
              <View style={styles.metaRow}>
                <View style={[styles.dot, { backgroundColor: accent }]} />
                <AppText variant="small" numberOfLines={1}>
                  {roleLabel(player.role)}
                  {player.status === 'eliminated'
                    ? ' · out'
                    : player.status === 'pending_tag'
                      ? ' · tag pending'
                      : ''}
                </AppText>
              </View>
              {(player.flags?.length ?? 0) > 0 ? (
                <View style={styles.flagRows}>
                  {(player.flags ?? []).map((flag) => (
                    <View key={`${player.id}-${flag.kind}`} style={styles.flagLine}>
                      <AppText variant="small" numberOfLines={1} style={styles.flags}>
                        {FLAG_LABEL[flag.kind]} ·{' '}
                      </AppText>
                      <Digits variant="monoSmall" style={styles.flags}>
                        {formatClock(now - flag.since)}
                      </Digits>
                    </View>
                  ))}
                </View>
              ) : null}
            </View>
            {isHost && !isMe && view.phase !== 'ended' ? (
              <IconButton
                icon="kick"
                accessibilityLabel={`Remove ${player.name}`}
                variant="ghost"
                size="sm"
                onPress={() => kick(player.id, player.name)}
              />
            ) : (
              <View style={[styles.roleChip, { borderColor: accent }]}>
                <AppText variant="small" style={{ color: accent, fontWeight: '700' }}>
                  {player.role === 'denner' ? 'D' : player.role === 'hider' ? 'H' : 'S'}
                </AppText>
              </View>
            )}
          </View>
        )
      })}

      {isHost && view.phase !== 'ended' ? (
        <View style={styles.section}>
          <View style={styles.sectionHead}>
            <AppText variant="heading">Host controls</AppText>
            <AppText variant="small">You decide disputes</AppText>
          </View>
          {disputes.length === 0 ? (
            <AppText variant="small" style={styles.mutedLine}>
              No open disputes. Disputed tags appear here with both sides named.
            </AppText>
          ) : (
            disputes.map((dispute) => (
              <View key={dispute.tagId} style={styles.disputeCard}>
                <View style={styles.disputeCopy}>
                  <AppText variant="label">
                    {dispute.byName} tagged {dispute.targetName}
                  </AppText>
                  <AppText variant="small">
                    {dispute.targetName} disputes it. Was the tag within reach?
                  </AppText>
                </View>
                <View style={styles.disputeActions}>
                  <Pill
                    label="Void tag"
                    size="sm"
                    variant="secondary"
                    onPress={() => resolve(dispute.tagId, false)}
                    style={styles.disputeButton}
                  />
                  <Pill
                    label="Count tag"
                    size="sm"
                    variant="accent"
                    tone="coral"
                    onPress={() => resolve(dispute.tagId, true)}
                    style={styles.disputeButton}
                  />
                </View>
              </View>
            ))
          )}
          <Pressable accessibilityRole="button" onPress={endGame} style={styles.endRow}>
            <Icon name="flag" size={18} color={colors.danger} />
            <AppText variant="label" style={styles.endText}>
              End game
            </AppText>
            <AppText variant="small" style={styles.endHelp}>
              Records an aborted result
            </AppText>
          </Pressable>
        </View>
      ) : null}

      <SettingsReadOnly view={view} />

      <View style={styles.footer}>
        <Pill label="Leave game" variant="secondary" fullWidth onPress={onLeave} />
        <AppText variant="small" align="center" style={styles.leaveHelp}>
          Location sharing stops immediately. The game continues for everyone else.
        </AppText>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: space.md,
  },
  headerCopy: { gap: 1, flex: 1 },
  headerSubRow: { flexDirection: 'row', alignItems: 'baseline' },
  roleBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 30,
    paddingHorizontal: 10,
    borderRadius: radius.full,
  },
  roleBadgeText: { fontWeight: '700' },
  dot: { width: 7, height: 7, borderRadius: 4 },
  playerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingVertical: space.sm,
  },
  rowBorder: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  playerCopy: { flex: 1, gap: 2 },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  flags: { color: colors.amber },
  flagRows: { gap: 1 },
  flagLine: { flexDirection: 'row', alignItems: 'center' },
  roleChip: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  section: {
    paddingTop: space.xl,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
    marginTop: space.sm,
  },
  sectionHead: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    paddingBottom: space.xs,
  },
  mutedLine: { color: colors.muted, paddingVertical: space.xs },
  disputeCard: {
    backgroundColor: colors.amberSoft,
    borderRadius: radius.sm,
    padding: space.sm,
    gap: space.sm,
    marginTop: space.xs,
  },
  disputeCopy: { gap: 2 },
  disputeActions: { flexDirection: 'row', gap: space.xs },
  disputeButton: { flex: 1 },
  endRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    paddingVertical: space.md,
    marginTop: space.xs,
  },
  endText: { color: colors.danger },
  endHelp: { marginLeft: 'auto', color: colors.muted },
  settingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
    paddingVertical: 7,
  },
  settingLabel: { color: colors.muted },
  settingValueWrap: { flexShrink: 1, alignItems: 'flex-end' },
  settingValue: { color: colors.ink },
  footer: {
    paddingTop: space.xl,
    gap: space.xs,
  },
  leaveHelp: { color: colors.faint },
})
