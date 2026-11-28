import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { router } from 'expo-router'
import BottomSheet, { BottomSheetScrollView } from '@gorhom/bottom-sheet'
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
import { Icon } from '../src/ui/Icon'
import { IconButton } from '../src/ui/IconButton'
import { ListRow } from '../src/ui/ListRow'
import { Pill } from '../src/ui/Pill'
import { SheetModal, SheetModalHandle, sheetBackgroundStyle, sheetHandleStyle } from '../src/ui/Sheet'
import { AppText } from '../src/ui/Text'
import { showToast } from '../src/ui/Toast'
import { colors, layout, radius, shadow, space } from '../src/ui/tokens'
import { formatKmShort, modeLabel } from '../src/util/format'

const MODE_ICON = {
  hide_seek: 'lock',
  manhunt: 'navigation',
} as const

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

  const snapPoints = useMemo(
    () => [Math.round(height * 0.3), Math.round(height * 0.6), Math.round(height * 0.92)],
    [height],
  )
  const collapsedSnap = snapPoints[0] ?? Math.round(height * 0.3)

  useEffect(() => {
    if (effectiveFix && !centered.current) {
      centered.current = true
      setMapCenter({ lat: effectiveFix.lat, lng: effectiveFix.lng })
    }
  }, [effectiveFix])

  useEffect(() => {
    if (status !== 'open') return
    listLobbies({ lat: anchor.lat, lng: anchor.lng })
    const timer = setInterval(() => {
      listLobbies({ lat: anchor.lat, lng: anchor.lng })
    }, 20_000)
    return () => clearInterval(timer)
  }, [anchor.lat, anchor.lng, listLobbies, status])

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

  return (
    <View style={styles.root}>
      <MapBase
        center={mapCenter}
        zoom={zoom}
        onCenterChange={setMapCenter}
        onPress={handleMapPress}
        attributionTop={false}
        attributionBottom={collapsedSnap + 80}
        renderOverlay={(viewport) => (
          <>
            <MapCircle
              circle={{ center: anchor, radius: 1200 }}
              viewport={viewport}
              stroke="rgba(21,23,26,0.13)"
              fill="rgba(21,23,26,0.018)"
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
              label={username}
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
        pointerEvents="box-none"
        style={[styles.mapControls, { bottom: collapsedSnap + 82 }]}
      >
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
        <IconButton
          icon="locate"
          accessibilityLabel="Centre on my location"
          variant="dark"
          onPress={() => void onLocate()}
          badge={!effectiveFix}
        />
      </View>

      <View
        pointerEvents="box-none"
        style={[styles.actions, { bottom: collapsedSnap + 12 }]}
      >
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
      >
        <BottomSheetScrollView
          contentContainerStyle={[
            styles.sheetContent,
            { paddingBottom: Math.max(insets.bottom, space.md) + space.lg },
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
              subtitle={`${modeLabel(lobby.mode)} · ${lobby.players}/${lobby.max}`}
              icon={MODE_ICON[lobby.mode]}
              iconBackground={lobby.mode === 'hide_seek' ? colors.coralSoft : colors.cyanSoft}
              iconColor={lobby.mode === 'hide_seek' ? colors.coralDark : colors.cyan}
              onPress={() => joinFromList(lobby)}
              trailing={
                <View style={styles.rowTrailing}>
                  <AppText variant="monoSmall" style={styles.rowDistance}>
                    {formatKmShort(lobby.distanceKm)}
                  </AppText>
                  <Pill
                    label={lobby.players >= lobby.max ? 'Full' : 'Join'}
                    size="sm"
                    variant={lobby.players >= lobby.max ? 'ghost' : 'primary'}
                    disabled={lobby.players >= lobby.max}
                    onPress={() => joinFromList(lobby)}
                    haptic={false}
                    style={styles.joinPill}
                  />
                </View>
              }
            />
          ))}

          {!lobbiesLoading && lobbies.length === 0 ? (
            <View style={styles.empty}>
              <View style={styles.emptyIcon}>
                <Icon name="map" size={26} color={colors.muted} />
              </View>
              <AppText variant="label" align="center">
                No public games nearby
              </AppText>
              <AppText variant="small" align="center" style={styles.emptyBody}>
                Start one and share the 6-character code. Friends can join from anywhere.
              </AppText>
              <Pill
                label="Create a game"
                icon="plus"
                size="sm"
                variant="secondary"
                onPress={goCreate}
              />
            </View>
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

        {DEV_TOOLING ? <DevProfileSection zoom={zoom} onZoomChange={setZoom} /> : null}
      </SheetModal>
    </View>
  )
}

function statusIsLive(status: string): boolean {
  return status === 'open' || status === 'connecting' || status === 'reconnecting'
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.canvas },
  topArea: {
    position: 'absolute',
    left: 0,
    right: 0,
    paddingHorizontal: layout.screenPadding,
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
  },
  actions: {
    position: 'absolute',
    left: layout.screenPadding,
    right: layout.screenPadding,
    flexDirection: 'row',
    gap: 10,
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
  rowDistance: { color: colors.muted },
  joinPill: {},
  empty: {
    alignItems: 'center',
    gap: space.sm,
    paddingVertical: space.xl,
  },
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
  connDot: { width: 9, height: 9, borderRadius: 5 },
})
