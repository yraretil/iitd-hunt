import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  Alert,
  BackHandler,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  Vibration,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { router } from 'expo-router'
import Animated, {
  cancelAnimation,
  FadeIn,
  SlideInDown,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated'
import * as Haptics from 'expo-haptics'
import type { GameWinner, Intent, LatLng } from '@den/shared'

import { DEV_TOOLING } from '../src/constants/env'
import { devApplyPosition } from '@dev-tools'
import { useDevStore } from '../src/dev/devStore'
import {
  BannerCard,
  GameBanners,
  OutsidePulse,
  type BannerModel,
} from '../src/game/GameBanners'
import { GameOverCard } from '../src/game/GameOverCard'
import { GameOverlays } from '../src/game/GameOverlays'
import { GameSheet } from '../src/game/GameSheet'
import { CompassWidget } from '../src/game/CompassWidget'
import {
  blackoutActive,
  buildPrimary,
  phaseTimer,
  phaseTitle,
} from '../src/game/logic'
import { PrimaryAction } from '../src/game/PrimaryAction'
import { SecondaryPill } from '../src/game/SecondaryPill'
import { TagCard } from '../src/game/TagCard'
import { useGameClock } from '../src/game/useGameClock'
import { useNoticeFeedback } from '../src/game/useNoticeFeedback'
import { useGameTracking } from '../src/location'
import { useGamePermissions } from '../src/location/permissions'
import {
  FALLBACK_LOCATION,
  useEffectiveFix,
  useLocationStore,
} from '../src/location/store'
import { useGameAlerts } from '../src/notify'
import { MapBase } from '../src/map/MapBase'
import { MapMarker } from '../src/map/overlays'
import { zoomForRadius } from '../src/map/projection'
import { useNetStore } from '../src/net/store'
import type { Role } from '../src/net/types'
import { Icon } from '../src/ui/Icon'
import { IconButton } from '../src/ui/IconButton'
import { Pill } from '../src/ui/Pill'
import { AppText } from '../src/ui/Text'
import { showToast } from '../src/ui/Toast'
import { colors, layout, radius, shadow, space } from '../src/ui/tokens'
import { clamp, formatClock } from '../src/util/format'

const CONNECTION_BANNER: BannerModel = {
  key: 'connection',
  title: 'Reconnecting to the game',
  detail: 'Keep DEN open — your last position is still in play',
  tone: colors.amber,
  icon: 'wifiOff',
}

export default function GameScreen() {
  const insets = useSafeAreaInsets()
  const { width, height } = useWindowDimensions()
  const view = useNetStore((s) => s.view)
  const playerId = useNetStore((s) => s.playerId)
  const notices = useNetStore((s) => s.notices)
  const status = useNetStore((s) => s.status)
  const lastError = useNetStore((s) => s.lastError)
  const sendIntent = useNetStore((s) => s.sendIntent)
  const sendHost = useNetStore((s) => s.sendHost)
  const sendLocation = useNetStore((s) => s.sendLocation)
  const sendLocationLost = useNetStore((s) => s.sendLocationLost)
  const leaveLobby = useNetStore((s) => s.leaveLobby)
  const permissions = useGamePermissions()
  const effectiveFix = useEffectiveFix()
  const devOverride = useDevStore((s) => s.gpsOverride)
  const tracking = useLocationStore((s) => s.tracking)
  const now = useGameClock()
  useGameTracking()
  useGameAlerts()

  const requested = useRef<string | null>(null)
  const centered = useRef(false)
  const zoneKeyRef = useRef<string | null>(null)
  const lockRequested = useRef(false)
  const lockKeyRef = useRef<string>('')
  const roleRef = useRef<Role | null>(null)
  const outsideRef = useRef(false)
  const mountedAt = useRef(Date.now())

  const [mapCenter, setMapCenter] = useState<LatLng>(
    view?.zone?.center ?? FALLBACK_LOCATION,
  )
  const [zoom, setZoom] = useState(16)
  const [compassVisible, setCompassVisible] = useState(true)
  const [blackoutLockSent, setBlackoutLockSent] = useState(false)
  const [roleBanner, setRoleBanner] = useState<BannerModel | null>(null)
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const [initialHiders, setInitialHiders] = useState(0)
  const [sheetOpen, setSheetOpen] = useState(false)

  // A kick closes the socket (the server sends error/kicked first). The game
  // screen must not keep showing a stale live view after that.
  useEffect(() => {
    if (lastError?.code !== 'kicked') return
    useNetStore.getState().clearLobby()
    router.replace('/home')
  }, [lastError?.code])

  const me = view?.me
  const phase = view?.phase ?? 'lobby'
  const blackout = view ? blackoutActive(view, now) : false
  const meLockKey = me?.lock?.blobId ?? ''
  const mePoint = useMemo<LatLng | null>(
    () => (effectiveFix ? { lat: effectiveFix.lat, lng: effectiveFix.lng } : null),
    [effectiveFix],
  )
  const accent =
    me?.role === 'denner' ? colors.coral : me?.role === 'hider' ? colors.cyan : colors.ink
  const primary = useMemo(
    () => buildPrimary(view, now, blackoutLockSent),
    [view, now, blackoutLockSent],
  )
  const outside = Boolean(me?.outsideWarningUntil && me.outsideWarningUntil > now)
  const timer = phaseTimer(view, now)
  const paused = view?.paused ?? false
  const compassReading =
    me?.role === 'denner' ? view?.compass ?? null : me?.role === 'hider' ? view?.tracked ?? null : null
  const tagTotalMs = (view?.settings.tagConfirmSec ?? 20) * 1000

  const winner = useMemo<GameWinner>(() => {
    for (let index = notices.length - 1; index >= 0; index -= 1) {
      const entry = notices[index]
      if (!entry || entry.at < mountedAt.current) continue
      if (entry.notice.type === 'game_over') return entry.notice.winner
    }
    return view?.hidersLeft === 0 ? 'denners' : 'hiders'
  }, [notices, view?.hidersLeft])

  useNoticeFeedback(notices, Boolean(view && (phase === 'headstart' || phase === 'hunt')))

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

  // The phase-7 hook owns the stream, the background task and the
  // permission-loss report. Permissions are requested once per game in the
  // effect above; do not re-run `refresh()` from a render-scoped object or it
  // will set state and loop (the hook returns a fresh object each render).

  // First view: centre on the play zone and fit it above the action bar.
  useEffect(() => {
    if (!view || centered.current) return
    centered.current = true
    const anchor = view.zone?.center ?? view.me.lock?.center ?? mePoint ?? FALLBACK_LOCATION
    setMapCenter(anchor)
    if (view.zone) {
      setZoom(
        clamp(
          zoomForRadius(
            view.zone.center.lat,
            Math.min(width, height),
            view.zone.radius,
            0.68,
          ),
          12,
          18,
        ),
      )
    }
  }, [height, mePoint, view, width])

  // Zone shrinks re-centre deliberately; a new circle must not be off-screen.
  useEffect(() => {
    const zone = view?.zone
    if (!zone) return
    const key = `${zone.center.lat},${zone.center.lng},${zone.radius}`
    const previous = zoneKeyRef.current
    zoneKeyRef.current = key
    if (previous === null || previous === key) return
    setMapCenter(zone.center)
    setZoom(
      clamp(zoomForRadius(zone.center.lat, Math.min(width, height), zone.radius, 0.68), 12, 18),
    )
  }, [height, view?.zone, width])

  // Reset the blackout lock latch for every new blackout (each shrink).
  useEffect(() => {
    setBlackoutLockSent(false)
    lockRequested.current = false
  }, [view?.blackout?.until])

  // A server-accepted lock arrives as a new blob id; only then is the spot locked.
  useEffect(() => {
    if (lockKeyRef.current === meLockKey) return
    lockKeyRef.current = meLockKey
    if (!lockRequested.current) return
    lockRequested.current = false
    if (view && blackoutActive(view, Date.now())) setBlackoutLockSent(true)
  }, [meLockKey, view])

  // Role changes mid-game: zombie conversion and elimination are both abrupt.
  useEffect(() => {
    const role = view?.me.role
    if (!role) return
    const previous = roleRef.current
    roleRef.current = role
    if (previous === null || previous === role) return
    const eliminated = view?.me.status === 'eliminated'
    const banner: BannerModel =
      role === 'denner'
        ? {
            key: `role-${Date.now()}`,
            title: 'You are a denner now',
            detail: 'Full visibility, compass and tag are yours',
            tone: colors.coral,
            icon: 'target',
          }
        : eliminated
          ? {
              key: `role-${Date.now()}`,
              title: 'You are out',
              detail: 'Spectating the denner view — blobs only',
              tone: colors.ink,
              icon: 'eye',
            }
          : {
              key: `role-${Date.now()}`,
              title: 'You are spectating',
              detail: 'Denner view · blobs only',
              tone: colors.ink,
              icon: 'eye',
            }
    setRoleBanner(banner)
    void Haptics.notificationAsync(
      role === 'denner'
        ? Haptics.NotificationFeedbackType.Success
        : Haptics.NotificationFeedbackType.Warning,
    )
    const timerId = setTimeout(() => setRoleBanner(null), 6500)
    return () => clearTimeout(timerId)
  }, [view?.me.role, view?.me.status])

  // Outside the zone: one firm vibration at the transition, then the pulse.
  useEffect(() => {
    if (outside && !outsideRef.current) {
      Vibration.vibrate([0, 180, 110, 180])
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)
    }
    outsideRef.current = outside
  }, [outside])

  useEffect(() => {
    if (startedAt !== null) return
    if (phase === 'headstart' || phase === 'hunt') setStartedAt(Date.now())
  }, [phase, startedAt])

  useEffect(() => {
    if (phase !== 'headstart' && phase !== 'hunt') return
    setInitialHiders((current) => Math.max(current, view?.hidersLeft ?? 0))
  }, [phase, view?.hidersLeft])

  useEffect(() => {
    if (phase === 'ended') setSheetOpen(false)
  }, [phase])

  // Android back must not silently pop the route while the GPS is still on.
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (sheetOpen) {
        setSheetOpen(false)
        return true
      }
      Alert.alert('Leave this game?', 'Your location sharing stops immediately.', [
        { text: 'Stay', style: 'cancel' },
        {
          text: 'Leave',
          style: 'destructive',
          onPress: () => {
            leaveLobby()
            router.replace('/home')
          },
        },
      ])
      return true
    })
    return () => subscription.remove()
  }, [leaveLobby, sheetOpen])

  const act = (intent: Intent) => {
    sendIntent(intent)
  }

  const submitLock = () => {
    lockRequested.current = true
    act({ kind: 'lock' })
  }

  const handlePrimary = () => {
    switch (primary.onIntent) {
      case 'lock':
        submitLock()
        break
      case 'relocate':
        act({ kind: 'relocate' })
        break
      case 'tag':
        act({ kind: 'tag' })
        break
      case 'decoy':
        act({ kind: 'decoy' })
        break
      default:
        break
    }
  }

  const leaveGame = () => {
    leaveLobby()
    router.replace('/home')
  }

  const confirmLeave = () => {
    Alert.alert('Leave this game?', 'Your location sharing stops immediately.', [
      { text: 'Stay', style: 'cancel' },
      { text: 'Leave', style: 'destructive', onPress: leaveGame },
    ])
  }

  const handleMapPress = (point: LatLng) => {
    if (!DEV_TOOLING || !devOverride) return
    devApplyPosition(point, sendLocation)
  }

  const openPlayers = () => setSheetOpen(true)

  if (!view || !me) {
    return (
      <View style={styles.root}>
        <MapBase
          center={mapCenter}
          zoom={14}
          onCenterChange={setMapCenter}
          attributionBottom={insets.bottom + 96}
          renderOverlay={(viewport) =>
            mePoint ? (
              <MapMarker point={mePoint} viewport={viewport} kind="me" color={colors.cyan} size={19} />
            ) : null
          }
        />
        <View pointerEvents="box-none" style={[styles.top, { paddingTop: insets.top + 8 }]}>
          <View style={[styles.statusPill, shadow.floating]}>
            <View style={[styles.roleDot, { backgroundColor: colors.faint }]} />
            <AppText variant="small" style={styles.phaseText}>
              WAITING FOR GAME
            </AppText>
            <View style={styles.statusDivider} />
            <AppText variant="monoSmall" style={styles.statusMuted}>
              {status === 'open' ? 'SYNCING' : 'OFFLINE'}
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

  const backgroundWarning =
    permissions.foreground === 'granted' && permissions.background === 'denied'
  const showCompass = Boolean(
    compassVisible && compassReading && phase === 'hunt' && !blackout && !me.pendingTag,
  )
  const showSecondary = phase !== 'ended'
  const decoyCount = me.decoysLeft ?? 0
  const decoysAvailable = view.settings.decoys > 0 && me.role === 'hider'
  // Decoys only exist once denners can see blobs (or track by compass).
  const canDecoy =
    decoysAvailable && phase === 'hunt' && decoyCount > 0 && me.status === 'active' && !me.pendingTag
  const showCompassToggle = Boolean(compassReading && phase === 'hunt' && !blackout)
  const mapControlBottom = insets.bottom + 138
  const compassBottom = insets.bottom + 200

  return (
    <View style={styles.root}>
      <MapBase
        center={mapCenter}
        zoom={zoom}
        onCenterChange={setMapCenter}
        onZoomChange={setZoom}
        onPress={handleMapPress}
        attributionBottom={insets.bottom + 150}
        renderOverlay={(viewport) => (
          <GameOverlays
            view={view}
            mePoint={mePoint}
            accuracy={effectiveFix?.accuracy ?? null}
            accent={accent}
            viewport={viewport}
          />
        )}
      />

      {blackout ? <View pointerEvents="none" style={styles.blackout} /> : null}
      {blackout ? (
        <View pointerEvents="none" style={[styles.blackoutLabelWrap, { top: height * 0.42 }]}>
          <View style={styles.blackoutCard}>
            <AppText variant="heading" color={colors.white} style={styles.blackoutTitle}>
              BLACKOUT
            </AppText>
            {me.role === 'denner' || me.role === 'spectator' ? (
              <AppText variant="monoSmall" color={colors.white} style={styles.blackoutSub}>
                {view.blackout ? formatClock(view.blackout.until - now) : '--:--'} · no blobs, no compass
              </AppText>
            ) : (
              <AppText variant="monoSmall" color={colors.white} style={styles.blackoutSub}>
                Denners visible · {view.blackout ? formatClock(view.blackout.until - now) : '--:--'}
              </AppText>
            )}
          </View>
        </View>
      ) : null}
      {outside ? <OutsidePulse /> : null}

      {phase !== 'ended' ? (
        <>
          <View pointerEvents="box-none" style={[styles.top, { paddingTop: insets.top + 8 }]}>
            <View style={[styles.statusPill, shadow.floating]}>
              <View style={[styles.roleDot, { backgroundColor: accent }]} />
              <AppText variant="small" numberOfLines={1} style={styles.phaseText}>
                {phaseTitle(view, now)}
              </AppText>
              <View style={styles.statusDivider} />
              <AppText
                variant="mono"
                numberOfLines={1}
                style={[styles.timer, paused && styles.timerPaused]}
              >
                {timer}
              </AppText>
              <View style={styles.statusDivider} />
              <View style={styles.hiders}>
                <Icon name="users" size={14} color={colors.muted} />
                <AppText variant="monoSmall" style={styles.hidersText}>
                  {view.hidersLeft}
                </AppText>
              </View>
              <SharingDot active={tracking} />
            </View>
          </View>

          <View pointerEvents="box-none" style={[styles.statusStack, { top: insets.top + 64 }]}>
            {backgroundWarning ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Open settings to allow background location"
                onPress={() => void permissions.openSettings()}
                style={styles.backgroundPill}
              >
                <Icon name="alert" size={14} color={colors.amber} />
                <AppText variant="small" style={styles.backgroundText}>
                  Background off · keep DEN open
                </AppText>
              </Pressable>
            ) : null}
            {status !== 'open' ? <BannerCard banner={CONNECTION_BANNER} /> : null}
            {roleBanner ? <BannerCard banner={roleBanner} /> : null}
            <GameBanners view={view} notices={notices} now={now} onOpenPlayers={openPlayers} />
          </View>

          {showCompass && compassReading ? (
            <View style={[styles.compass, { bottom: compassBottom }]} pointerEvents="none">
              <CompassWidget
                band={compassReading.band}
                sector={compassReading.sector}
                role={me.role === 'denner' ? 'denner' : 'hider'}
                compact={me.role !== 'denner'}
                showArrow={view.settings.compass.arrow}
              />
            </View>
          ) : null}

          {!me.pendingTag ? (
            <View pointerEvents="box-none" style={[styles.mapControls, { bottom: mapControlBottom }]}>
              <IconButton
                icon="locate"
                accessibilityLabel="Centre on me"
                onPress={() => {
                  if (mePoint) setMapCenter(mePoint)
                  else showToast('Waiting for a GPS fix')
                }}
              />
            </View>
          ) : null}

          {showSecondary ? (
            <View pointerEvents="box-none" style={[styles.bottom, { bottom: insets.bottom + 16 }]}>
              {me.pendingTag ? (
                <>
                  {/* The ⋯ menu now lives in the bottom row; keep the same
                      entry reachable while a tag response takes the row over. */}
                  <View style={styles.secondaryRow}>
                    <SecondaryPill icon="users" label="Players" onPress={openPlayers} />
                  </View>
                  <TagCard
                    byName={me.pendingTag.byName}
                    autoConfirmAt={me.pendingTag.autoConfirmAt}
                    now={now}
                    totalMs={tagTotalMs}
                    onConfirm={() =>
                      act({ kind: 'tag_response', tagId: me.pendingTag!.tagId, accept: true })
                    }
                    onDispute={() =>
                      act({ kind: 'tag_response', tagId: me.pendingTag!.tagId, accept: false })
                    }
                  />
                </>
              ) : (
                <>
                  <View style={styles.secondaryRow}>
                    {decoysAvailable ? (
                      <SecondaryPill
                        icon="copy"
                        label="Decoy"
                        count={decoyCount}
                        disabled={!canDecoy}
                        onPress={() => act({ kind: 'decoy' })}
                      />
                    ) : null}
                    {showCompassToggle ? (
                      <SecondaryPill
                        icon="compass"
                        label="Compass"
                        selected={compassVisible}
                        onPress={() => setCompassVisible((value) => !value)}
                      />
                    ) : null}
                    <SecondaryPill icon="users" label="Players" onPress={openPlayers} />
                  </View>
                  <PrimaryAction model={primary} onPress={handlePrimary} />
                </>
              )}
            </View>
          ) : null}
        </>
      ) : (
        <GameOverCard
          view={view}
          winner={winner}
          now={now}
          startedAt={startedAt}
          initialHiders={initialHiders}
          onBackHome={leaveGame}
          // The replay route reads the id from the path; it shares the live
          // socket, so no reconnect happens when leaving the game screen.
          onWatchReplay={() => router.push(`/replay/${view.gameId}`)}
        />
      )}

      {sheetOpen ? (
        <View style={styles.sheetOverlay}>
          <Animated.View entering={FadeIn.duration(160)} style={StyleSheet.absoluteFill}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close players"
              onPress={() => setSheetOpen(false)}
              style={styles.sheetBackdrop}
            />
          </Animated.View>
          <Animated.View
            entering={SlideInDown.duration(220)}
            style={[
              styles.sheet,
              { maxHeight: height * 0.84, paddingBottom: Math.max(insets.bottom, 20) + 8 },
            ]}
          >
            <View style={styles.sheetGrabber} />
            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={styles.sheetContent}
              keyboardShouldPersistTaps="handled"
              style={styles.sheetScroll}
            >
              <GameSheet
                view={view}
                now={now}
                playerId={playerId}
                onHost={sendHost}
                onLeave={confirmLeave}
                onClose={() => setSheetOpen(false)}
              />
            </ScrollView>
          </Animated.View>
        </View>
      ) : null}
    </View>
  )
}

/** Is this phone currently sharing its location? Green and pulsing when live. */
function SharingDot({ active }: { active: boolean }) {
  const pulse = useSharedValue(1)

  useEffect(() => {
    if (!active) {
      cancelAnimation(pulse)
      pulse.value = 1
      return
    }
    pulse.value = withRepeat(
      withSequence(withTiming(0.3, { duration: 900 }), withTiming(1, { duration: 900 })),
      -1,
      false,
    )
    return () => cancelAnimation(pulse)
  }, [active, pulse])

  const dotStyle = useAnimatedStyle(() => ({ opacity: pulse.value }))

  return (
    <Animated.View
      accessible
      accessibilityRole="text"
      accessibilityLabel={active ? 'Sharing location' : 'Location off'}
      style={[styles.shareDot, active ? styles.shareDotLive : styles.shareDotOff, dotStyle]}
    />
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.canvas },
  top: {
    position: 'absolute',
    left: layout.screenPadding,
    right: layout.screenPadding,
    alignItems: 'center',
    zIndex: 30,
    elevation: 30,
  },
  statusPill: {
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
    letterSpacing: 0.7,
    fontWeight: '700',
    color: colors.muted,
    maxWidth: 98,
  },
  statusDivider: {
    width: StyleSheet.hairlineWidth,
    height: 18,
    backgroundColor: colors.lineStrong,
  },
  timer: { fontSize: 16, color: colors.ink, minWidth: 56, textAlign: 'center' },
  timerPaused: { color: colors.amber, fontSize: 13 },
  statusMuted: { color: colors.muted, marginLeft: 'auto' },
  hiders: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  hidersText: { color: colors.muted },
  shareDot: { width: 8, height: 8, borderRadius: 4, marginLeft: 2 },
  shareDotLive: { backgroundColor: colors.green },
  shareDotOff: { backgroundColor: colors.faint },
  statusStack: {
    position: 'absolute',
    left: layout.screenPadding,
    gap: 7,
    maxWidth: '87%',
    zIndex: 25,
    elevation: 25,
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
  blackout: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(21,23,26,0.33)',
  },
  blackoutLabelWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 22,
    elevation: 22,
  },
  blackoutCard: {
    backgroundColor: 'rgba(21,23,26,0.86)',
    borderRadius: radius.lg,
    paddingHorizontal: space.xl,
    paddingVertical: 12,
    alignItems: 'center',
    gap: 2,
  },
  blackoutTitle: {
    fontSize: 21,
    letterSpacing: 3,
    color: colors.white,
    lineHeight: 25,
  },
  blackoutSub: { color: 'rgba(255,255,255,0.82)', fontSize: 12 },
  compass: {
    position: 'absolute',
    right: layout.screenPadding,
    zIndex: 20,
    elevation: 20,
  },
  mapControls: {
    position: 'absolute',
    right: layout.screenPadding,
    zIndex: 20,
    elevation: 20,
  },
  bottom: {
    position: 'absolute',
    left: layout.screenPadding,
    right: layout.screenPadding,
    gap: 10,
    zIndex: 30,
    elevation: 30,
  },
  secondaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    flexWrap: 'wrap',
  },
  sheetOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: 'flex-end',
    zIndex: 60,
    elevation: 60,
  },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: colors.scrim,
  },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    paddingHorizontal: layout.screenPadding,
    paddingTop: 8,
    ...shadow.sheet,
  },
  sheetGrabber: {
    alignSelf: 'center',
    width: 42,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.lineStrong,
    marginBottom: 6,
  },
  sheetContent: {
    paddingBottom: 12,
  },
  sheetScroll: { flexShrink: 1 },
})
