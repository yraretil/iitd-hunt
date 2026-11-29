import React, { useCallback, useMemo, useRef, useState } from 'react'
import { StyleSheet, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { router } from 'expo-router'
import type { LatLng, ReplayDoc } from '@den/shared'
import { activeBlackoutAt, createReplayIndex } from '@den/shared'

import { MapBase } from '../map/MapBase'
import { zoomForRadius } from '../map/projection'
import { IconButton } from '../ui/IconButton'
import { Pill } from '../ui/Pill'
import type { SheetModalHandle } from '../ui/Sheet'
import { AppText } from '../ui/Text'
import { colors, radius, shadow, space } from '../ui/tokens'
import { useReplayClient } from './client'
import { ReplayEventSheet } from './EventSheet'
import { clamp, formatGameDateShort, modeName, winnerLabel } from './format'
import { ReplayDynamicLayer, ReplayStaticLayer } from './layers'
import {
  createPlaybackStore,
  PlaybackDriver,
  PlaybackProvider,
  usePlayback,
} from './playback'
import { ReplayTimeline } from './Timeline'

/** Replay screen: full-bleed map, animated truth and a scrub-timeline. */
export function ReplayViewer({ doc }: { doc: ReplayDoc }) {
  const insets = useSafeAreaInsets()
  const { height } = useWindowDimensions()
  const index = useMemo(() => createReplayIndex(doc), [doc])
  const [store] = useState(() => createPlaybackStore(index.start, index.end))
  const meId = useReplayClient((s) => s.playerId)
  const eventSheetRef = useRef<SheetModalHandle>(null)

  const anchor = useMemo<LatLng>(() => {
    const area = doc.settings.playArea
    if (area) return area.center
    const first = index.players.find((player) => player.track)
    if (first?.track) {
      return { lat: first.track.lat[0] ?? 0, lng: first.track.lng[0] ?? 0 }
    }
    return { lat: 28.545, lng: 77.1926 }
  }, [doc.settings.playArea, index])

  const [center, setCenter] = useState<LatLng>(anchor)
  const [zoom, setZoom] = useState(() => {
    const area = doc.settings.playArea
    const radius = area?.radius ?? 600
    return clamp(zoomForRadius(anchor.lat, height, radius, 0.72), 12, 17.5)
  })

  const fit = useCallback(() => {
    const area = doc.settings.playArea
    setCenter(area?.center ?? anchor)
    setZoom(clamp(zoomForRadius(anchor.lat, height, area?.radius ?? 600, 0.72), 12, 17.5))
  }, [anchor, doc.settings.playArea, height])

  return (
    <PlaybackProvider store={store}>
      <PlaybackDriver store={store} />
      <View style={styles.root}>
        <MapBase
          center={center}
          zoom={zoom}
          onCenterChange={setCenter}
          onZoomChange={setZoom}
          attributionBottom={insets.bottom + 208}
          renderOverlay={(viewport) => (
            <>
              <ReplayStaticLayer index={index} viewport={viewport} />
              <ReplayDynamicLayer index={index} viewport={viewport} meId={meId} />
            </>
          )}
        />

        <View pointerEvents="box-none" style={[styles.topBar, { paddingTop: insets.top + 8 }]}>
          <IconButton
            icon="back"
            accessibilityLabel="Back"
            variant="light"
            onPress={() => {
              if (router.canGoBack()) router.back()
              else router.replace('/home')
            }}
          />
          <View style={[styles.titlePill, shadow.floating]}>
            <View
              style={[
                styles.titleDot,
                {
                  backgroundColor:
                    doc.winner === 'hiders'
                      ? colors.cyan
                      : doc.winner === 'denners'
                        ? colors.coral
                        : colors.ink,
                },
              ]}
            />
            <View style={styles.titleCopy}>
              <AppText variant="label" numberOfLines={1} style={styles.title}>
                {winnerLabel(doc.winner)}
              </AppText>
              <AppText variant="small" numberOfLines={1} style={styles.subtitle}>
                {modeName(doc.mode)} · {formatGameDateShort(doc.startedAt)}
              </AppText>
            </View>
          </View>
          <Pill
            label="Events"
            icon="flag"
            variant="secondary"
            size="sm"
            onPress={() => eventSheetRef.current?.present()}
            accessibilityLabel={`Open game events (${index.markers.length})`}
          />
        </View>

        <ReplayBlackoutBanner index={index} top={insets.top + 74} />

        <View pointerEvents="box-none" style={[styles.mapControls, { bottom: insets.bottom + 208 }]}>
          <IconButton
            icon="plus"
            accessibilityLabel="Zoom in"
            onPress={() => setZoom((value) => Math.min(18, value + 1))}
          />
          <IconButton
            icon="minus"
            accessibilityLabel="Zoom out"
            onPress={() => setZoom((value) => Math.max(11, value - 1))}
          />
          <IconButton icon="locate" accessibilityLabel="Fit play area" variant="dark" onPress={fit} />
        </View>

        <View pointerEvents="box-none" style={[styles.timeline, { bottom: insets.bottom + 10 }]}>
          <ReplayTimeline index={index} />
        </View>

        <ReplayEventSheet
          index={index}
          sheetRef={eventSheetRef}
          onSeek={(next) => store.getState().seek(next)}
        />
      </View>
    </PlaybackProvider>
  )
}

/** Fixed blackout label; subscribes to the clock without re-rendering the map. */
function ReplayBlackoutBanner({
  index,
  top,
}: {
  index: ReturnType<typeof createReplayIndex>
  top: number
}) {
  const t = usePlayback((state) => state.t)
  const blackout = activeBlackoutAt(index, t)
  if (!blackout) return null
  return (
    <View pointerEvents="none" style={[styles.blackoutWrap, { top }]}>
      <View style={[styles.blackoutPill, shadow.floating]}>
        <View style={styles.blackoutDot} />
        <AppText variant="label" style={styles.blackoutText}>
          BLACKOUT
        </AppText>
        <AppText variant="small" style={styles.blackoutSub}>
          denners blind
        </AppText>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.canvas },
  topBar: {
    position: 'absolute',
    left: space.sm,
    right: space.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  titlePill: {
    flex: 1,
    height: 54,
    borderRadius: radius.full,
    backgroundColor: colors.surface,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    paddingHorizontal: 14,
  },
  titleDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  titleCopy: { flex: 1, gap: 0 },
  title: { fontSize: 15 },
  subtitle: { fontSize: 12, lineHeight: 15 },
  mapControls: {
    position: 'absolute',
    right: space.sm,
    gap: 8,
  },
  blackoutWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  blackoutPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    height: 42,
    borderRadius: radius.full,
    backgroundColor: 'rgba(255,255,255,0.95)',
  },
  blackoutDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.ink,
  },
  blackoutText: {
    letterSpacing: 1.4,
    fontSize: 15,
  },
  blackoutSub: {
    color: colors.muted,
    fontSize: 13,
  },
  timeline: {
    position: 'absolute',
    left: space.sm,
    right: space.sm,
  },
})
