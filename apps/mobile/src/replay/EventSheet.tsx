import React from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import type { ReplayIndex, ReplayMarker } from '@den/shared'

import { SheetModal, type SheetModalHandle } from '../ui/Sheet'
import { AppText } from '../ui/Text'
import { colors, radius, space } from '../ui/tokens'
import { formatTimecode, markerColor } from './format'

type EventSheetProps = {
  index: ReplayIndex
  sheetRef: React.RefObject<SheetModalHandle | null>
  onSeek: (t: number) => void
}

function eventSubtitle(marker: ReplayMarker): string {
  return marker.detail ?? 'Game event'
}

/** Scrollable event log; tapping a row seeks the replay to that moment. */
export function ReplayEventSheet({ index, sheetRef, onSeek }: EventSheetProps) {
  const markers = index.markers
  return (
    <SheetModal ref={sheetRef} snapPoints={['52%', '86%']}>
      <View style={styles.header}>
        <View>
          <AppText variant="heading">Game events</AppText>
          <AppText variant="small">
            {markers.length === 0
              ? 'No tagged events in this game'
              : `${markers.length} moments · tap to seek`}
          </AppText>
        </View>
      </View>

      <View style={styles.list}>
        {markers.map((marker, i) => (
          <Pressable
            key={`${marker.kind}-${marker.t}-${i}`}
            accessibilityRole="button"
            accessibilityLabel={`Seek to ${formatTimecode(marker.t - index.start)}: ${marker.title}`}
            onPress={() => {
              onSeek(marker.t)
              sheetRef.current?.dismiss()
            }}
            style={({ pressed }) => [styles.row, pressed && styles.pressed]}
          >
            <AppText variant="monoSmall" style={styles.time}>
              {formatTimecode(marker.t - index.start)}
            </AppText>
            <View style={[styles.dot, { backgroundColor: markerColor(marker.kind) }]} />
            <View style={styles.copy}>
              <AppText variant="label" numberOfLines={1} style={styles.title}>
                {marker.title}
              </AppText>
              <AppText variant="small" numberOfLines={1}>
                {eventSubtitle(marker)}
              </AppText>
            </View>
            <View style={styles.kindPill}>
              <AppText variant="small" style={[styles.kindText, { color: markerColor(marker.kind) }]}>
                {marker.kind === 'elimination' ? 'OUT' : marker.kind.toUpperCase()}
              </AppText>
            </View>
          </Pressable>
        ))}
      </View>
    </SheetModal>
  )
}

const styles = StyleSheet.create({
  header: {
    paddingBottom: space.sm,
  },
  list: {
    gap: 2,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: 54,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  pressed: {
    opacity: 0.6,
  },
  time: {
    width: 46,
    color: colors.muted,
    fontSize: 12,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  copy: {
    flex: 1,
    gap: 1,
  },
  title: {
    fontSize: 15,
  },
  kindPill: {
    paddingHorizontal: 8,
    height: 22,
    borderRadius: radius.full,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  kindText: {
    fontSize: 11,
    letterSpacing: 0.6,
    fontWeight: '700',
  },
})
