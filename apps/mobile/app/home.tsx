import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { reloadAppAsync } from 'expo'
import { router, useIsFocused } from 'expo-router'
import BottomSheet, {
  BottomSheetFooter,
  BottomSheetScrollView,
  type BottomSheetFooterProps,
} from '@gorhom/bottom-sheet'
import type { LobbySummary } from '@den/shared'

import { DEV_TOOLING } from '../src/constants/env'
import { DevGpsBanner, DevProfileSection, devApplyPosition } from '@dev-tools'
import { useDevStore } from '../src/dev/devStore'
import { useDeviceLocation } from '../src/location/useDeviceLocation'
import { FALLBACK_LOCATION, useLocationStore, useEffectiveFix } from '../src/location/store'
import { MapBase } from '../src/map/MapBase'
import { AccuracyCircle, MapCircle, MapMarker } from '../src/map/overlays'
import { useNetStore } from '../src/net/store'
import { useSession } from '../src/state/session'
import { Avatar } from '../src/ui/Avatar'
import { Digits } from '../src/ui/Digits'
import { Icon } from '../src/ui/Icon'
import { IconButton } from '../src/ui/IconButton'
import { ListRow } from '../src/ui/ListRow'
import { Pill } from '../src/ui/Pill'
import { Segmented, type SegmentOption } from '../src/ui/Segmented'
import { SheetModal, SheetModalHandle, sheetBackgroundStyle, sheetHandleStyle } from '../src/ui/Sheet'
import { AppText } from '../src/ui/Text'
import { showToast } from '../src/ui/Toast'
import { colors, layout, radius, shadow, space, withAlpha } from '../src/ui/tokens'
import {
  getThemePreference,
  saveThemePreference,
  type ThemePreference,
} from '../src/ui/theme'
import { modeLabel } from '../src/util/format'

const MODE_ICON = {
  hide_seek: 'lock',
  manhunt: 'navigation',
} as const

const THEME_OPTIONS: readonly SegmentOption<ThemePreference>[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
]

export default function HomeScreen() {
  const insets = useSafeAreaInsets()
  const { height } = useWindowDimensions()
  const username = useSession((s) => s.username) ?? 'Player'
  const status = useNetStore((s) => s.status)
  const view = useNetStore((s) => s.view)
  const lobbies = useNetStore((s) => s.lobbies)
  const lobbiesLoading = useNetStore((s) => s.lobbiesLoading)
  const listLobbies = useNetStore((s) => s.listLobbies)
  const joinLobby = useNetStore((s) => s.joinLobby)
  const connect = useNetStore((s) => s.connect)
  const { locateMe, busy } = useDeviceLocation()
  const effectiveFix = useEffectiveFix()
  const devOverride = useDevStore((s) => s.gpsOverride)
  const setDevOverride = useDevStore((s) => s.setGpsOverride)

  const anchor = effectiveFix
    ? { lat: effectiveFix.lat, lng: effectiveFix.lng }
    : FALLBACK_LOCATION
  const [mapCenter, setMapCenter] = useState(anchor)
  const [zoom, setZoom] = useState(15)
  const [sheetIndex, setSheetIndex] = useState(0)
  const centered = useRef(false)
  const sheetRef = useRef<BottomSheet>(null)
  const profileRef = useRef<SheetModalHandle>(null)
  const [themePref, setThemePref] = useState<ThemePreference>(getThemePreference)

  // Styles are frozen at module load, so a new palette only lands after the JS
  // bundle reloads. reloadAppAsync works in dev and release builds alike.
  const changeTheme = useCallback(
    (next: ThemePreference) => {
      if (next === themePref) return
      setThemePref(next)
      saveThemePreference(next)
      try {
        void reloadAppAsync('theme changed').catch(() => {
          showToast('Restart DEN to apply')
        })
      } catch {
        showToast('Restart DEN to apply')
      }
    },
    [themePref],
  )

  const snapPoints = useMemo(
    () => [
      Math.round(height * 0.39) + insets.bottom,
      Math.round(height * 0.6) + insets.bottom,
      // Fully open stops just under the search pill (top inset + 8 + 56 + 24 gap).
      Math.round(height - insets.top - 88) + insets.bottom,
    ],
    [height, insets.bottom, insets.top],
  )
  const collapsedSnap = snapPoints[0] ?? Math.round(height * 0.3)

  useEffect(() => {
    if (effectiveFix && !centered.current) {
      centered.current = true
      setMapCenter({ lat: effectiveFix.lat, lng: effectiveFix.lng })
    }
  }, [effectiveFix])

  // Poll the public browser only while Home is on screen. The anchor is read
  // through a ref so GPS updates don't re-fire the request (the server limits
  // browsing to a few calls a minute).
  const focused = useIsFocused()
  const anchorRef = useRef(anchor)
  anchorRef.current = anchor
  useEffect(() => {
    if (status !== 'open' || !focused) return
    const refresh = () => listLobbies({ lat: anchorRef.current.lat, lng: anchorRef.current.lng })
    refresh()
    const timer = setInterval(refresh, 20_000)
    return () => clearInterval(timer)
  }, [focused, listLobbies, status])

  useEffect(() => {
    if (view && view.phase !== 'lobby' && view.phase !== 'ended') {
      router.replace('/game')
    }
  }, [view?.gameId, view?.phase])

  const goCreate = useCallback(() => {
    router.push('/lobby?new=1')
  }, [])

  const openJoin = useCallback(() => {
    router.push('/join')
  }, [])

  const renderFooter = useCallback(
    (props: BottomSheetFooterProps) => (
      <BottomSheetFooter {...props}>
        <View style={[styles.actions, { paddingBottom: insets.bottom + space.sm }]}>
          <Pill
            label="Join code"
            icon="key"
            variant="secondary"
            size="lg"
            style={styles.actionSecondary}
            onPress={openJoin}
          />
          <Pill
            label="Create game"
            icon="plus"
            variant="primary"
            size="lg"
            style={styles.actionPrimary}
            onPress={goCreate}
          />
        </View>
      </BottomSheetFooter>
    ),
    [goCreate, insets.bottom, openJoin],
  )

  const joinFromList = useCallback(
    (lobby: LobbySummary) => {
      if (!lobby.code) {
        showToast('That game is invite-only right now', 'warn')
        return
      }
      const ok = joinLobby(lobby.code)
      if (ok) router.push('/lobby?joining=1')
    },
    [joinLobby],
  )

  const onLocate = async () => {
    await locateMe()
    const fix = useLocationStore.getState().fix
    if (fix) {
      setMapCenter({ lat: fix.lat, lng: fix.lng })
      setZoom(16)
    } else {
      showToast('Location is off. Enable it to find games near you.', 'warn')
    }
  }

  const handleMapPress = (point: { lat: number; lng: number }) => {
    if (DEV_TOOLING && devOverride) {
      devApplyPosition(point)
      setMapCenter(point)
    }
  }

  const changeName = () => {
    profileRef.current?.dismiss()
    router.push('/username?edit=1')
  }

  const statusLabel =
    status === 'open'
      ? 'Connected'
      : status === 'reconnecting'
        ? 'Reconnecting…'
        : status === 'connecting'
          ? 'Connecting…'
          : 'Offline'

  const statusColor =
    status === 'open' ? colors.green : status === 'reconnecting' || status === 'connecting' ? colors.amber : colors.faint
  const gameLive = view?.phase === 'headstart' || view?.phase === 'hunt'

  return (
    <View style={styles.root}>
      <MapBase
        center={mapCenter}
        zoom={zoom}
        onCenterChange={setMapCenter}
        onZoomChange={setZoom}
        onPress={handleMapPress}
        attributionTop={false}
        attributionBottom={collapsedSnap + 80}
        renderOverlay={(viewport) => (
          <>
            <MapCircle
              circle={{ center: anchor, radius: 1200 }}
              viewport={viewport}
              stroke={withAlpha(colors.ink, 0.13)}
              fill={withAlpha(colors.ink, 0.018)}
              dashed
              strokeWidth={1.5}
            />
            {effectiveFix ? (
              <AccuracyCircle
                point={anchor}
                accuracy={Math.max(15, effectiveFix.accuracy)}
                viewport={viewport}
              />
            ) : null}
            <MapMarker
              point={anchor}
              viewport={viewport}
              kind="me"
              color={devOverride && DEV_TOOLING ? colors.coral : colors.cyan}
              size={20}
            />
          </>
        )}
      />

      <View pointerEvents="box-none" style={[styles.topArea, { paddingTop: insets.top + 8 }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Browse lobbies nearby"
          onPress={() => sheetRef.current?.snapToIndex(1)}
          style={[styles.searchPill, shadow.floating]}
        >
          <Icon name="search" size={20} color={colors.muted} />
          <View style={styles.searchCopy}>
            <AppText variant="label" style={styles.searchTitle}>
              Lobbies nearby
            </AppText>
            <AppText variant="small" numberOfLines={1}>
              {status === 'open' ? 'Public games around you' : 'Connecting to DEN…'}
            </AppText>
          </View>
          <View style={styles.countBubble}>
            <AppText variant="monoSmall" style={styles.countText}>
              {lobbies.length}
            </AppText>
          </View>
        </Pressable>
      </View>

      {DEV_TOOLING ? <DevGpsBanner top={insets.top + 78} /> : null}

      <View
        pointerEvents={sheetIndex === 0 ? 'box-none' : 'none'}
        style={[
          styles.mapControls,
          { bottom: collapsedSnap + 12, opacity: sheetIndex === 0 ? 1 : 0 },
        ]}
      >
        <IconButton
          icon="locate"
          accessibilityLabel="Centre on my location"
          variant="dark"
          onPress={() => void onLocate()}
          badge={!effectiveFix}
        />
      </View>

      <BottomSheet
        ref={sheetRef}
        index={0}
        snapPoints={snapPoints}
        backgroundStyle={sheetBackgroundStyle}
        handleIndicatorStyle={sheetHandleStyle}
        onChange={setSheetIndex}
        enablePanDownToClose={false}
        enableDynamicSizing={false}
        animateOnMount
        footerComponent={renderFooter}
      >
        <BottomSheetScrollView
          contentContainerStyle={[
            styles.sheetContent,
            { paddingBottom: FOOTER_HEIGHT + insets.bottom + space.lg },
          ]}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.sheetHeader}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Open profile"
              onPress={() => profileRef.current?.present()}
              style={styles.profileButton}
            >
              <Avatar name={username} size={42} />
              <View style={styles.profileCopy}>
                <AppText variant="label">{username}</AppText>
                <View style={styles.statusRow}>
                  <View style={[styles.statusDot, { backgroundColor: statusColor }]} />
                  <AppText variant="small">{statusLabel}</AppText>
                </View>
              </View>
            </Pressable>
            <IconButton
              icon="refresh"
              accessibilityLabel="Refresh lobbies"
              size="sm"
              variant="ghost"
              onPress={() => listLobbies({ lat: anchor.lat, lng: anchor.lng })}
            />
          </View>

          <View style={styles.listTitleRow}>
            <View>
              <AppText variant="heading">Nearby lobbies</AppText>
              <AppText variant="small">
                {lobbiesLoading
                  ? 'Updating…'
                  : lobbies.length === 0
                    ? 'No public games yet'
                    : `${lobbies.length} within a few km`}
              </AppText>
            </View>
            {sheetIndex > 0 ? (
              <IconButton
                icon="chevronDown"
                accessibilityLabel="Collapse lobbies"
                variant="ghost"
                size="sm"
                onPress={() => sheetRef.current?.snapToIndex(0)}
              />
            ) : null}
          </View>

          {status !== 'open' ? (
            <View style={styles.offlineBanner}>
              <Icon name="wifiOff" size={16} color={colors.muted} />
              <AppText variant="small" style={styles.offlineText}>
                {status === 'reconnecting' || status === 'connecting'
                  ? 'Connecting to the game server — you can still set up a lobby.'
                  : 'Offline. We will reconnect automatically.'}
              </AppText>
            </View>
          ) : null}

          {lobbiesLoading && lobbies.length === 0 ? (
            <View style={styles.loadingRow}>
              <ActivityIndicator color={colors.ink} />
              <AppText variant="small">Looking around you…</AppText>
            </View>
          ) : null}

          {lobbies.map((lobby) => (
            <ListRow
              key={lobby.id}
              title={lobby.name}
              subtitle={
                <View style={styles.rowSubtitleRow}>
                  <AppText variant="small" numberOfLines={1} style={styles.rowSubtitle}>
                    {modeLabel(lobby.mode)} · {lobby.players}/{lobby.max} ·{' '}
                  </AppText>
                  <Digits variant="monoSmall" style={styles.rowSubtitle}>
                    {lobby.distanceBucket}
                  </Digits>
                </View>
              }
              icon={MODE_ICON[lobby.mode]}
              iconBackground={lobby.mode === 'hide_seek' ? colors.coralSoft : colors.cyanSoft}
              iconColor={lobby.mode === 'hide_seek' ? colors.coralDark : colors.cyan}
              onPress={() => joinFromList(lobby)}
              trailing={
                <Pill
                  label={lobby.players >= lobby.max ? 'Full' : 'Join'}
                  size="sm"
                  variant={lobby.players >= lobby.max ? 'ghost' : 'primary'}
                  disabled={lobby.players >= lobby.max}
                  onPress={() => joinFromList(lobby)}
                  haptic={false}
                />
              }
            />
          ))}

          {!lobbiesLoading && lobbies.length === 0 ? (
            sheetIndex === 0 ? (
              <View style={styles.emptyCompact}>
                <View style={styles.emptyCompactCopy}>
                  <AppText variant="label" numberOfLines={1}>
                    No public games nearby
                  </AppText>
                  <AppText variant="small" numberOfLines={1}>
                    Create one below and share the code
                  </AppText>
                </View>
              </View>
            ) : (
              <View style={styles.empty}>
                <View style={styles.emptyIcon}>
                  <Icon name="map" size={26} color={colors.muted} />
                </View>
                <AppText variant="label" align="center">
                  No public games nearby
                </AppText>
                <AppText variant="small" align="center" style={styles.emptyBody}>
                  Create one below and share the 6-character code. Friends can join from anywhere.
                </AppText>
              </View>
            )
          ) : null}
        </BottomSheetScrollView>
      </BottomSheet>

      <SheetModal ref={profileRef} snapPoints={['62%']}>
        <View style={styles.profileHeader}>
          <Avatar name={username} size={64} />
          <View style={styles.profileHeaderCopy}>
            <AppText variant="heading">{username}</AppText>
            <AppText variant="small">No account · this device only</AppText>
          </View>
        </View>

        <View style={styles.group}>
          <ListRow
            icon="pencil"
            title="Change name"
            subtitle="Visible to players in your lobby"
            onPress={changeName}
            chevron
          />
          {gameLive ? null : (
            <ListRow
              icon="route"
              title="Past games"
              subtitle="Replays of your finished games"
              onPress={() => {
                profileRef.current?.dismiss()
                router.push('/history')
              }}
              chevron
            />
          )}
          <ListRow
            icon="radio"
            title="Connection"
            subtitle={statusLabel}
            trailing={
              <View style={[styles.connDot, { backgroundColor: statusColor }]} />
            }
            onPress={() => {
              if (!statusIsLive(status)) {
                const session = useSession.getState()
                if (session.deviceId && session.username) {
                  connect({
                    deviceId: session.deviceId,
                    name: session.username,
                    token: session.token ?? undefined,
                  })
                }
              } else {
                showToast('Connection is healthy')
              }
            }}
          />
        </View>

        <View style={styles.themeSection}>
          <AppText variant="small" style={styles.themeTitle}>
            Theme
          </AppText>
          <Segmented options={THEME_OPTIONS} value={themePref} onChange={changeTheme} />
          <AppText variant="small" style={styles.themeHint}>
            DEN reloads to apply the theme.
          </AppText>
        </View>

        {DEV_TOOLING ? <DevProfileSection zoom={zoom} onZoomChange={setZoom} /> : null}
      </SheetModal>
    </View>
  )
}

function statusIsLive(status: string): boolean {
  return status === 'open' || status === 'connecting' || status === 'reconnecting'
}

/** Pill row (lg pill + top padding) pinned to the bottom of the lobby sheet. */
const FOOTER_HEIGHT = 72

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.canvas },
  topArea: {
    position: 'absolute',
    left: 0,
    right: 0,
    paddingHorizontal: layout.screenPadding,
    zIndex: 30,
    elevation: 30,
  },
  searchPill: {
    height: 56,
    borderRadius: radius.full,
    backgroundColor: colors.surface,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    gap: 10,
  },
  searchCopy: { flex: 1, gap: 0 },
  searchTitle: { fontSize: 16 },
  countBubble: {
    minWidth: 34,
    height: 34,
    borderRadius: 17,
    paddingHorizontal: 8,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  countText: { color: colors.ink },
  mapControls: {
    position: 'absolute',
    right: layout.screenPadding,
    gap: 8,
    zIndex: 20,
    elevation: 20,
  },
  actions: {
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: layout.screenPadding,
    paddingTop: space.sm,
    backgroundColor: colors.surface,
  },
  actionSecondary: { flex: 1 },
  actionPrimary: { flex: 1.2 },
  sheetContent: {
    paddingHorizontal: layout.screenPadding,
    gap: space.xs,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: space.xs,
    paddingBottom: space.sm,
  },
  profileButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    flex: 1,
  },
  profileCopy: { gap: 1 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  statusDot: { width: 7, height: 7, borderRadius: 4 },
  listTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: space.xs,
    paddingBottom: space.xxs,
  },
  offlineBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.sm,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginBottom: space.xs,
  },
  offlineText: { flex: 1, color: colors.muted },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingVertical: space.lg,
    justifyContent: 'center',
  },
  rowTrailing: {
    alignItems: 'flex-end',
    gap: 3,
  },
  rowSubtitle: { color: colors.muted },
  rowSubtitleRow: { flexDirection: 'row', alignItems: 'center' },
  empty: {
    alignItems: 'center',
    gap: space.sm,
    paddingVertical: space.xl,
  },
  emptyCompact: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingVertical: space.sm,
  },
  emptyCompactCopy: { flex: 1, gap: 1 },
  emptyIcon: {
    width: 56,
    height: 56,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: space.xxs,
  },
  emptyBody: { maxWidth: 280, marginBottom: space.xs },
  profileHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingBottom: space.lg,
  },
  profileHeaderCopy: { gap: 3 },
  group: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
    paddingTop: space.xs,
    paddingBottom: space.sm,
  },
  themeSection: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
    paddingTop: space.md,
    gap: space.xs,
  },
  themeTitle: { color: colors.muted, fontWeight: '600' },
  themeHint: { color: colors.faint },
  connDot: { width: 9, height: 9, borderRadius: 5 },
})
