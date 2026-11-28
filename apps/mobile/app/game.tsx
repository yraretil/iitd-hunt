import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  Alert,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { router } from 'expo-router'
import * as Haptics from 'expo-haptics'
import type { Intent, LatLng } from '@den/shared'

import { DEV_TOOLING } from '../src/constants/env'
import { devApplyPosition } from '@dev-tools'
import { useDevStore } from '../src/dev/devStore'
import { useGamePermissions } from '../src/location/permissions'
import { FALLBACK_LOCATION, useEffectiveFix, useLocationStore } from '../src/location/store'
import { startGameTracking, stopGameTracking } from '../src/location/tracking'
import { MapBase } from '../src/map/MapBase'
import { AccuracyCircle, MapCircle, MapMarker } from '../src/map/overlays'
import { zoomForRadius } from '../src/map/projection'
import { useNetStore } from '../src/net/store'
import type { FlagKind, PlayerView } from '../src/net/types'
import { Avatar } from '../src/ui/Avatar'
import { Icon, IconName } from '../src/ui/Icon'
import { IconButton } from '../src/ui/IconButton'
import { LocationSharingIndicator } from '../src/ui/LocationSharing'
import { Pill } from '../src/ui/Pill'
import { SheetModal, SheetModalHandle } from '../src/ui/Sheet'
import { AppText } from '../src/ui/Text'
import { showToast } from '../src/ui/Toast'
import { colors, layout, radius, shadow, space } from '../src/ui/tokens'
import { formatClock, phaseLabel, roleLabel } from '../src/util/format'

const FLAG_LABEL: Record<FlagKind, string> = {
  location_off: 'Location off',
  mock_location: 'Mock location',
  speed: 'Impossible speed',
  left_count_circle: 'Left count circle',
  left_freeze_circle: 'Left freeze circle',
  low_accuracy: 'Weak GPS',
}

type PrimaryAction = {
  label: string
  icon: IconName
  disabled: boolean
  onPress: () => void
  tone: 'coral' | 'cyan' | 'ink'
}

export default function GameScreen() {
  const insets = useSafeAreaInsets()
  const { width } = useWindowDimensions()
  const view = useNetStore((s) => s.view)
  const playerId = useNetStore((s) => s.playerId)
  const sendIntent = useNetStore((s) => s.sendIntent)
  const sendLocation = useNetStore((s) => s.sendLocation)
  const sendLocationLost = useNetStore((s) => s.sendLocationLost)
  const leaveLobby = useNetStore((s) => s.leaveLobby)
  const permissions = useGamePermissions()
  const effectiveFix = useEffectiveFix()
  const devOverride = useDevStore((s) => s.gpsOverride)

  const playersRef = useRef<SheetModalHandle>(null)
  const requested = useRef<string | null>(null)
  const centered = useRef(false)
  const [now, setNow] = useState(view?.now ?? Date.now())
  const [mapCenter, setMapCenter] = useState<LatLng>(
    view?.me.lock?.center ?? view?.zone?.center ?? FALLBACK_LOCATION,
  )
  const [zoom, setZoom] = useState(16)
  const tracking = useLocationStore((s) => s.tracking)

  useEffect(() => {
    if (view) setNow(view.now)
  }, [view?.now])

  useEffect(() => {
    const timer = setInterval(() => setNow((value) => value + 1000), 1000)
    return () => clearInterval(timer)
  }, [])

  // Ask for foreground + background the moment a game actually exists.
  useEffect(() => {
    if (!view || requested.current === view.gameId) return
    requested.current = view.gameId
    void (async () => {
      const current = await permissions.refresh()
      if (current.foreground && current.background && current.notifications) return
      const next = await permissions.requestForGame()
      if (!next.foreground) {
        sendLocationLost('permission')
        showToast('Location is off. DEN cannot place you on the map.', 'error')
      }
    })()
  }, [permissions, sendLocationLost, view])

  // Share only while the game is live.
  useEffect(() => {
    if (!view || view.phase === 'lobby' || view.phase === 'ended') {
      void stopGameTracking()
      return
    }
    let cancelled = false
    void startGameTracking().then((ok) => {
      if (!ok && !cancelled) sendLocationLost('permission')
    })
    return () => {
      cancelled = true
      void stopGameTracking()
    }
  }, [sendLocationLost, view?.gameId, view?.phase])

  useEffect(() => {
    if (!view || centered.current) return
    centered.current = true
    const anchor = view.me.lock?.center ?? view.zone?.center
    if (anchor) setMapCenter(anchor)
    if (view.zone) setZoom(Math.max(13, Math.min(17.5, zoomForRadius(view.zone.center.lat, width, view.zone.radius, 0.8))))
  }, [view, width])

  const me = view?.me
  const mePoint: LatLng = effectiveFix
    ? { lat: effectiveFix.lat, lng: effectiveFix.lng }
    : me?.lock?.center ?? view?.zone?.center ?? FALLBACK_LOCATION

  const accent =
    me?.role === 'denner' ? colors.coral : me?.role === 'hider' ? colors.cyan : colors.ink
  const accentSoft =
    me?.role === 'denner' ? colors.coralSoft : me?.role === 'hider' ? colors.cyanSoft : colors.surfaceAlt

  const blackoutUntil = view?.blackout?.until ?? null
  const blackout = blackoutUntil !== null && blackoutUntil > now
  const phase = view?.phase ?? 'lobby'
  const timerTarget = phase === 'headstart' ? view?.phaseEndsAt ?? null : view?.endsAt ?? null
  const timer = phase === 'ended' ? 'END' : view?.paused ? 'PAUSED' : formatClock((timerTarget ?? now) - now)
  const tagCooldown = me?.tagCooldownUntil ? Math.max(0, me.tagCooldownUntil - now) : 0

  const playerName = (id: string) => view?.players.find((player) => player.id === id)?.name ?? 'Player'

  const act = (intent: Intent) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
    sendIntent(intent)
  }

  const leaveGame = () => {
    void stopGameTracking()
    leaveLobby()
    router.replace('/home')
  }

  const confirmLeave = () => {
    Alert.alert('Leave this game?', 'Your location sharing stops immediately.', [
      { text: 'Stay', style: 'cancel' },
      { text: 'Leave', style: 'destructive', onPress: leaveGame },
    ])
  }

  const primary: PrimaryAction = useMemo(() => {
    if (!view || !me) {
      return {
        label: 'Waiting for game',
        icon: 'clock',
        disabled: true,
        onPress: () => undefined,
        tone: 'ink',
      }
    }
    if (view.phase === 'ended') {
      return {
        label: 'Back to home',
        icon: 'arrowUpRight',
        disabled: false,
        onPress: () => leaveGame(),
        tone: 'ink',
      }
    }
    if (me.status === 'eliminated') {
      return {
        label: 'Eliminated',
        icon: 'eye',
        disabled: true,
        onPress: () => undefined,
        tone: 'ink',
      }
    }
    if (me.pendingTag) {
      return {
        label: 'Confirm tag',
        icon: 'check',
        disabled: false,
        onPress: () =>
          act({ kind: 'tag_response', tagId: me.pendingTag!.tagId, accept: true }),
        tone: 'coral',
      }
    }
    if (me.role === 'spectator') {
      return {
        label: 'Spectating',
        icon: 'eye',
        disabled: true,
        onPress: () => undefined,
        tone: 'ink',
      }
    }
    if (me.role === 'denner') {
      if (view.phase === 'headstart' || me.frozenUntil && me.frozenUntil > now) {
        return {
          label: me.frozenUntil && me.frozenUntil > now ? 'Frozen' : 'Counting',
          icon: 'clock',
          disabled: true,
          onPress: () => undefined,
          tone: 'coral',
        }
      }
      if (tagCooldown > 0) {
        return {
          label: `Tag · ${Math.ceil(tagCooldown / 1000)}s`,
          icon: 'target',
          disabled: true,
          onPress: () => undefined,
          tone: 'coral',
        }
      }
      return {
        label: 'Tag',
        icon: 'target',
        disabled: false,
        onPress: () => act({ kind: 'tag' }),
        tone: 'coral',
      }
    }
    // Hider
    if (blackout) {
      return {
        label: 'Lock new spot',
        icon: 'lock',
        disabled: false,
        onPress: () => act({ kind: 'lock' }),
        tone: 'cyan',
      }
    }
    if (view.phase === 'headstart' || me.protectedUntil) {
      if (me.lock) {
        return {
          label: 'Spot locked',
          icon: 'lock',
          disabled: true,
          onPress: () => undefined,
          tone: 'cyan',
        }
      }
      return {
        label: 'Lock spot',
        icon: 'lock',
        disabled: false,
        onPress: () => act({ kind: 'lock' }),
        tone: 'cyan',
      }
    }
    if (me.relocatingUntil) {
      return {
        label: 'Lock new spot',
        icon: 'lock',
        disabled: false,
        onPress: () => act({ kind: 'lock' }),
        tone: 'cyan',
      }
    }
    const relocations = me.relocationsLeft ?? 0
    if (relocations > 0 && view.phase === 'hunt') {
      return {
        label: `Relocate · ${relocations} left`,
        icon: 'swap',
        disabled: false,
        onPress: () => act({ kind: 'relocate' }),
        tone: 'cyan',
      }
    }
    return {
      label: 'Stay hidden',
      icon: 'eye',
      disabled: true,
      onPress: () => undefined,
      tone: 'cyan',
    }
  }, [blackout, me, now, tagCooldown, view])

  const handleMapPress = (point: LatLng) => {
    if (!DEV_TOOLING || !devOverride) return
    devApplyPosition(point, sendLocation)
  }

  if (!view || !me) {
    return (
      <View style={styles.root}>
        <MapBase
          center={mapCenter}
          zoom={14}
          onCenterChange={setMapCenter}
          attributionBottom={insets.bottom + 96}
          renderOverlay={(viewport) => (
            <MapMarker point={mapCenter} viewport={viewport} kind="me" color={colors.ink} />
          )}
        />
        <View style={[styles.top, { paddingTop: insets.top + 8 }]}>
          <View style={[styles.statusPill, shadow.floating]}>
            <AppText variant="label">Waiting for the game</AppText>
            <AppText variant="monoSmall" style={styles.statusMuted}>
              {useNetStore.getState().status === 'open' ? 'SYNCING' : 'OFFLINE'}
            </AppText>
          </View>
        </View>
        <View style={[styles.bottom, { bottom: insets.bottom + 16 }]}>
          <Pill
            label="Back to lobby"
            variant="secondary"
            size="lg"
            fullWidth
            onPress={() => router.replace('/lobby')}
          />
        </View>
      </View>
    )
  }

  const frozen = me.frozenUntil !== null && me.frozenUntil !== undefined && me.frozenUntil > now
  const relocating = me.relocatingUntil !== null && me.relocatingUntil !== undefined && me.relocatingUntil > now
  const outside = me.outsideWarningUntil !== null && me.outsideWarningUntil !== undefined && me.outsideWarningUntil > now
  const backgroundWarning =
    permissions.foreground === 'granted' && permissions.background === 'denied'

  const banner =
    me.pendingTag
      ? { text: `Tagged by ${me.pendingTag.byName} — confirm or dispute`, tone: colors.coral }
      : outside
        ? { text: 'Outside the zone. Get back inside.', tone: colors.amber }
        : view.paused
          ? { text: 'Countdown paused — denner left the count circle', tone: colors.amber }
          : relocating
            ? { text: 'Relocating — lock a new spot before the window ends', tone: colors.cyan }
            : frozen
              ? { text: 'Frozen — stay inside the freeze circle', tone: colors.cyan }
              : null

  return (
    <View style={styles.root}>
      <MapBase
        center={mapCenter}
        zoom={zoom}
        onCenterChange={setMapCenter}
        onPress={handleMapPress}
        attributionBottom={insets.bottom + 150}
        renderOverlay={(viewport) => (
          <>
            {view.zone ? (
              <MapCircle
                circle={view.zone}
                viewport={viewport}
                stroke="rgba(21,23,26,0.48)"
                fill="rgba(21,23,26,0.025)"
                strokeWidth={2.5}
              />
            ) : null}
            {view.nextZone ? (
              <MapCircle
                circle={view.nextZone.circle}
                viewport={viewport}
                stroke={colors.cyan}
                fill="rgba(14,152,170,0.035)"
                dashed
                strokeWidth={2}
              />
            ) : null}
            {view.countCircles.map((entry) => (
              <MapCircle
                key={`count-${entry.dennerId}`}
                circle={entry.circle}
                viewport={viewport}
                stroke={colors.coral}
                fill="rgba(242,101,79,0.08)"
                dashed
                strokeWidth={1.5}
              />
            ))}
            {view.freezeCircles.map((entry) => (
              <MapCircle
                key={`freeze-${entry.dennerId}`}
                circle={entry.circle}
                viewport={viewport}
                stroke={colors.cyan}
                fill="rgba(14,152,170,0.08)"
                dashed
                strokeWidth={2}
              />
            ))}
            {view.blobs?.map((blob) => (
              <MapCircle
                key={`blob-${blob.id}`}
                circle={blob.circle}
                viewport={viewport}
                stroke="rgba(242,101,79,0.55)"
                fill="rgba(242,101,79,0.075)"
                dashed
                strokeWidth={1.5}
              />
            ))}
            {me.lock ? (
              <MapCircle
                circle={{ center: me.lock.center, radius: me.lock.radius }}
                viewport={viewport}
                stroke={accent}
                fill={me.role === 'hider' ? 'rgba(14,152,170,0.12)' : 'rgba(242,101,79,0.12)'}
                strokeWidth={2.5}
              />
            ) : null}
            {view.denners?.filter((denner) => denner.id !== me.id).map((denner) => (
              <MapMarker
                key={`denner-${denner.id}`}
                point={denner.pos}
                viewport={viewport}
                color={colors.coral}
                label={playerName(denner.id)}
                size={18}
              />
            ))}
            {effectiveFix ? (
              <AccuracyCircle
                point={mePoint}
                accuracy={Math.max(12, effectiveFix.accuracy)}
                viewport={viewport}
              />
            ) : null}
            <MapMarker
              point={mePoint}
              viewport={viewport}
              kind="me"
              color={accent}
              label="You"
              size={20}
            />
          </>
        )}
      />

      {blackout ? <View pointerEvents="none" style={styles.blackout} /> : null}
      <View pointerEvents="box-none" style={[styles.top, { paddingTop: insets.top + 8 }]}>
        <View style={[styles.statusPill, shadow.floating]}>
          <View style={[styles.roleDot, { backgroundColor: accent }]} />
          <AppText variant="small" style={styles.phaseText} numberOfLines={1}>
            {blackout ? 'BLACKOUT' : phaseLabel(phase).toUpperCase()}
          </AppText>
          <View style={styles.statusDivider} />
          <AppText variant="mono" style={styles.timer}>
            {timer}
          </AppText>
          <View style={styles.statusDivider} />
          <View style={styles.hiders}>
            <Icon name="users" size={14} color={colors.muted} />
            <AppText variant="monoSmall" style={styles.hidersText}>
              {view.hidersLeft}
            </AppText>
          </View>
        </View>
        <IconButton
          icon="dots"
          accessibilityLabel="Players and game menu"
          variant="light"
          onPress={() => playersRef.current?.present()}
        />
      </View>

      <View pointerEvents="box-none" style={[styles.statusStack, { top: insets.top + 68 }]}>
        <LocationSharingIndicator active={tracking} compact />
        {backgroundWarning ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => void permissions.openSettings()}
            style={styles.backgroundPill}
          >
            <Icon name="alert" size={14} color={colors.amber} />
            <AppText variant="small" style={styles.backgroundText}>
              Background off · keep DEN open
            </AppText>
          </Pressable>
        ) : null}
        {banner ? (
          <View style={[styles.banner, { borderColor: banner.tone }]}>
            <View style={[styles.bannerDot, { backgroundColor: banner.tone }]} />
            <AppText variant="small" style={styles.bannerText}>
              {banner.text}
            </AppText>
          </View>
        ) : null}
      </View>

      <View pointerEvents="box-none" style={[styles.mapControls, { bottom: insets.bottom + 132 }]}>
        <IconButton
          icon="locate"
          accessibilityLabel="Centre on me"
          onPress={() => setMapCenter(mePoint)}
        />
        <IconButton
          icon="plus"
          accessibilityLabel="Zoom in"
          onPress={() => setZoom((value) => Math.min(18, value + 1))}
        />
        <IconButton
          icon="minus"
          accessibilityLabel="Zoom out"
          onPress={() => setZoom((value) => Math.max(12, value - 1))}
        />
      </View>

      {phase !== 'ended' ? (
        <View pointerEvents="box-none" style={[styles.bottom, { bottom: insets.bottom + 16 }]}>
          <View style={styles.secondaryRow}>
            {me.pendingTag ? (
              <Pill
                label="Dispute"
                size="sm"
                variant="danger"
                onPress={() =>
                  me.pendingTag
                    ? act({ kind: 'tag_response', tagId: me.pendingTag.tagId, accept: false })
                    : undefined
                }
              />
            ) : null}
            {me.role === 'hider' && (me.decoysLeft ?? 0) > 0 ? (
              <Pill
                label={`Decoy · ${me.decoysLeft}`}
                icon="copy"
                size="sm"
                variant="secondary"
                onPress={() => act({ kind: 'decoy' })}
              />
            ) : null}
            <Pill
              label="Players"
              icon="users"
              size="sm"
              variant="secondary"
              onPress={() => playersRef.current?.present()}
            />
            {view.compass ? (
              <View style={[styles.compassPill, shadow.soft]}>
                <Icon name="compass" size={15} color={colors.coral} />
                <AppText variant="small" style={styles.compassText}>
                  {view.compass.band}
                </AppText>
              </View>
            ) : null}
          </View>
          <Pill
            label={primary.label}
            icon={primary.icon}
            size="lg"
            variant={primary.disabled ? 'secondary' : 'accent'}
            tone={primary.tone}
            fullWidth
            disabled={primary.disabled}
            onPress={primary.onPress}
          />
        </View>
      ) : (
        <View style={styles.endedOverlay} pointerEvents="auto">
          <View style={[styles.endedCard, shadow.floating]}>
            <View style={[styles.endedIcon, { backgroundColor: accentSoft }]}>
              <Icon name="flag" size={26} color={accent} />
            </View>
            <AppText variant="title" align="center">
              Game over
            </AppText>
            <AppText variant="body" align="center" style={styles.endedBody}>
              {view.hidersLeft === 0
                ? 'Every hider was caught. The denners take it.'
                : `${view.hidersLeft} ${view.hidersLeft === 1 ? 'hider' : 'hiders'} made it to the end.`}
            </AppText>
            <Pill
              label="Back to home"
              size="lg"
              fullWidth
              onPress={leaveGame}
              style={styles.endedButton}
            />
          </View>
        </View>
      )}

      <SheetModal ref={playersRef} snapPoints={['68%']}>
        <View style={styles.playersHeader}>
          <View>
            <AppText variant="heading">Players</AppText>
            <AppText variant="small">
              {view.hidersLeft} {view.hidersLeft === 1 ? 'hider' : 'hiders'} left · {phaseLabel(phase)}
            </AppText>
          </View>
          <View style={[styles.roleBadge, { backgroundColor: accentSoft }]}>
            <View style={[styles.roleDot, { backgroundColor: accent }]} />
            <AppText variant="small" style={{ color: accent, fontWeight: '600' }}>
              {roleLabel(me.role)}
            </AppText>
          </View>
        </View>

        {view.players.map((player) => {
          const isMe = player.id === playerId
          const roleColor =
            player.role === 'denner'
              ? colors.coral
              : player.role === 'hider'
                ? colors.cyan
                : colors.faint
          return (
            <View key={player.id} style={styles.playerRow}>
              <Avatar name={player.name} size={40} isHost={player.isHost} />
              <View style={styles.playerCopy}>
                <AppText variant="label" numberOfLines={1}>
                  {player.name}
                  {isMe ? ' (you)' : ''}
                </AppText>
                <View style={styles.playerMeta}>
                  <View style={[styles.roleDot, { backgroundColor: roleColor }]} />
                  <AppText variant="small">
                    {roleLabel(player.role)}
                    {player.status === 'eliminated'
                      ? ' · out'
                      : player.status === 'pending_tag'
                        ? ' · tag pending'
                        : ''}
                  </AppText>
                </View>
                {(player.flags?.length ?? 0) > 0 ? (
                  <AppText variant="small" style={styles.flags} numberOfLines={2}>
                    {(player.flags ?? [])
                      .map((flag) => `${FLAG_LABEL[flag.kind]} · ${formatClock(now - flag.since)}`)
                      .join('  ·  ')}
                  </AppText>
                ) : null}
              </View>
              <View style={[styles.roleChip, { borderColor: roleColor }]}>
                <AppText variant="small" style={{ color: roleColor, fontWeight: '600' }}>
                  {player.role === 'denner' ? 'D' : player.role === 'hider' ? 'H' : 'S'}
                </AppText>
              </View>
            </View>
          )
        })}

        <View style={styles.playersFooter}>
          {me.pendingTag ? (
            <Pill
              label="Dispute tag"
              variant="danger"
              fullWidth
              onPress={() => {
                act({ kind: 'tag_response', tagId: me.pendingTag!.tagId, accept: false })
                playersRef.current?.dismiss()
              }}
            />
          ) : null}
          <Pill label="Leave game" variant="secondary" fullWidth onPress={confirmLeave} />
          <AppText variant="small" align="center" style={styles.leaveHelp}>
            Location sharing stops immediately.
          </AppText>
        </View>
      </SheetModal>
    </View>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.canvas },
  top: {
    position: 'absolute',
    left: layout.screenPadding,
    right: layout.screenPadding,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  statusPill: {
    flex: 1,
    height: 48,
    backgroundColor: colors.surface,
    borderRadius: radius.full,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    gap: 8,
  },
  roleDot: { width: 7, height: 7, borderRadius: 4 },
  phaseText: {
    fontSize: 13,
    letterSpacing: 0.8,
    fontWeight: '700',
    color: colors.muted,
    maxWidth: 92,
  },
  statusDivider: {
    width: StyleSheet.hairlineWidth,
    height: 18,
    backgroundColor: colors.lineStrong,
  },
  timer: { fontSize: 16, color: colors.ink },
  statusMuted: { color: colors.muted, marginLeft: 'auto' },
  hiders: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  hidersText: { color: colors.muted },
  statusStack: {
    position: 'absolute',
    left: layout.screenPadding,
    gap: 7,
    maxWidth: '88%',
  },
  backgroundPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    backgroundColor: colors.amberSoft,
    borderRadius: radius.full,
    paddingHorizontal: 11,
    height: 30,
  },
  backgroundText: { color: colors.amber, fontWeight: '600' },
  banner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 7,
    alignSelf: 'flex-start',
    backgroundColor: colors.surface,
    borderRadius: radius.sm,
    borderLeftWidth: 3,
    paddingHorizontal: 11,
    paddingVertical: 8,
    ...shadow.soft,
  },
  bannerDot: { width: 7, height: 7, borderRadius: 4, marginTop: 5 },
  bannerText: { flexShrink: 1, color: colors.ink, fontWeight: '500' },
  blackout: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(21,23,26,0.22)',
  },
  mapControls: {
    position: 'absolute',
    right: layout.screenPadding,
    gap: 8,
  },
  bottom: {
    position: 'absolute',
    left: layout.screenPadding,
    right: layout.screenPadding,
    gap: space.sm,
  },
  secondaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  compassPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 38,
    paddingHorizontal: 12,
    borderRadius: radius.full,
    backgroundColor: colors.surface,
  },
  compassText: { textTransform: 'capitalize', color: colors.ink },
  endedOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(21,23,26,0.35)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: layout.screenPadding,
  },
  endedCard: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: space.xl,
    gap: space.sm,
    alignItems: 'center',
  },
  endedIcon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: space.xs,
  },
  endedBody: { color: colors.muted, textAlign: 'center' },
  endedButton: { marginTop: space.md },
  playersHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: space.md,
  },
  roleBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 30,
    paddingHorizontal: 10,
    borderRadius: radius.full,
  },
  playerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingVertical: space.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  playerCopy: { flex: 1, gap: 2 },
  playerMeta: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  flags: { color: colors.amber },
  roleChip: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playersFooter: {
    gap: space.sm,
    paddingTop: space.xl,
  },
  leaveHelp: { color: colors.faint },
})
