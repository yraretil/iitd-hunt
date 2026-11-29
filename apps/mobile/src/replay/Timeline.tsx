import React, { memo, useCallback, useMemo, useState } from 'react'
import { LayoutChangeEvent, Pressable, StyleSheet, View } from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import { runOnJS } from 'react-native-reanimated'
import * as Haptics from 'expo-haptics'
import type { ReplayIndex, ReplayMarker } from '@den/shared'

import { Icon } from '../ui/Icon'
import { AppText } from '../ui/Text'
import { colors, radius, shadow, space } from '../ui/tokens'
import { clamp, formatTimecode, markerColor, SPEEDS } from './format'
import { usePlayback, usePlaybackStore } from './playback'

type TimelineProps = {
  index: ReplayIndex
}

/** The track is inset from the touch target by this many pixels on each side. */
const TRACK_INSET = 7

/**
 * Bottom replay controls: event-ticked scrubber, play/pause, speed pills and a
 * mono timecode. Gestures are handled on the UI thread and hand a single seek
 * to JS, so dragging stays responsive while the map re-renders.
 */
export function ReplayTimeline({ index }: TimelineProps) {
  const t = usePlayback((state) => state.t)
  const store = usePlaybackStore()
  const [width, setWidth] = useState(0)
  const duration = index.duration
  const ratio = clamp((t - index.start) / duration, 0, 1)
  const phase =
    t >= index.end
      ? 'Final'
      : index.huntAt !== null && t < index.huntAt
        ? 'Headstart'
        : 'Hunt'

  const seek = useCallback(
    (next: number) => {
      store.getState().seek(index.start + clamp(next, 0, duration))
    },
    [duration, index.start, store],
  )

  const seekAtX = useCallback(
    (x: number) => {
      const usable = width - TRACK_INSET * 2
      if (usable <= 0) return
      seek((clamp(x - TRACK_INSET, 0, usable) / usable) * duration)
    },
    [duration, seek, width],
  )

  const scrubGesture = useMemo(() => {
    const tap = Gesture.Tap()
      .maxDistance(14)
      .onEnd((event, success) => {
        if (success) runOnJS(seekAtX)(event.x)
      })
    const pan = Gesture.Pan()
      .minDistance(0)
      .onBegin((event) => runOnJS(seekAtX)(event.x))
      .onUpdate((event) => runOnJS(seekAtX)(event.x))
    return Gesture.Exclusive(pan, tap)
  }, [seekAtX])

  const onLayout = (event: LayoutChangeEvent) => {
    setWidth(event.nativeEvent.layout.width)
  }

  return (
    <View style={styles.panel}>
      <View style={styles.topRow}>
        <View style={styles.phaseRow}>
          <View style={[styles.liveDot, { backgroundColor: phaseColor(phase) }]} />
          <AppText variant="small" numberOfLines={1} style={styles.phase}>
            {phase}
          </AppText>
        </View>
        <View style={styles.timeRow}>
          <AppText variant="mono" style={styles.time}>
            {formatTimecode(t - index.start)}
          </AppText>
          <AppText variant="monoSmall" style={styles.duration}>
            / {formatTimecode(duration)}
          </AppText>
        </View>
      </View>

      <GestureDetector gesture={scrubGesture}>
        <View style={styles.scrubTouch} onLayout={onLayout} accessibilityRole="adjustable">
          <View style={styles.track}>
            <View style={[styles.fill, { width: `${ratio * 100}%` }]} />
            <ReplayTicks markers={index.markers} start={index.start} duration={duration} />
            <View style={[styles.thumb, { left: `${ratio * 100}%` }]} />
          </View>
        </View>
      </GestureDetector>

      <View style={styles.bottomRow}>
        <PlayButton />
        <SpeedRow />
      </View>
    </View>
  )
}

/** Event ticks are static; keep them out of the 30 Hz timecode render. */
const ReplayTicks = memo(function ReplayTicks({
  markers,
  start,
  duration,
}: {
  markers: ReplayMarker[]
  start: number
  duration: number
}) {
  return (
    <>
      {markers.map((marker, i) => (
        <View
          key={`${marker.kind}-${marker.t}-${i}`}
          style={[
            styles.tick,
            {
              left: `${clamp((marker.t - start) / duration, 0, 1) * 100}%`,
              backgroundColor: markerColor(marker.kind),
            },
          ]}
        />
      ))}
    </>
  )
})

const PlayButton = memo(function PlayButton() {
  const playing = usePlayback((state) => state.playing)
  const store = usePlaybackStore()
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={playing ? 'Pause replay' : 'Play replay'}
      onPress={() => {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
        store.getState().toggle()
      }}
      style={({ pressed }) => [styles.playButton, pressed && styles.pressed]}
    >
      {playing ? (
        <View style={styles.pauseIcon}>
          <View style={styles.pauseBar} />
          <View style={styles.pauseBar} />
        </View>
      ) : (
        <Icon name="play" size={19} color={colors.onInk} />
      )}
    </Pressable>
  )
})

const SpeedRow = memo(function SpeedRow() {
  const speed = usePlayback((state) => state.speed)
  const store = usePlaybackStore()
  return (
    <View style={styles.speeds}>
      {SPEEDS.map((value) => {
        const selected = value === speed
        return (
          <Pressable
            key={value}
            accessibilityRole="button"
            accessibilityLabel={`${value} times speed`}
            onPress={() => {
              void Haptics.selectionAsync()
              store.getState().setSpeed(value)
            }}
            style={[styles.speed, selected && styles.speedSelected]}
          >
            <AppText
              variant="monoSmall"
              numberOfLines={1}
              allowFontScaling={false}
              style={[styles.speedText, selected && styles.speedTextSelected]}
            >
              {value}×
            </AppText>
          </Pressable>
        )
      })}
    </View>
  )
})

function phaseColor(phase: string): string {
  switch (phase) {
    case 'Headstart':
      return colors.amber
    case 'Hunt':
      return colors.coral
    default:
      return colors.ink
  }
}

const styles = StyleSheet.create({
  panel: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    paddingHorizontal: space.md,
    paddingTop: space.sm,
    paddingBottom: space.md,
    gap: space.xs,
    ...shadow.sheet,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  phaseRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: colors.coral,
  },
  phase: {
    color: colors.muted,
    textTransform: 'uppercase',
    letterSpacing: 0.7,
    fontSize: 11,
    lineHeight: 14,
  },
  timeRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'flex-end',
    gap: 4,
    flex: 1,
  },
  time: {
    fontSize: 17,
    lineHeight: 21,
  },
  duration: {
    color: colors.faint,
  },
  scrubTouch: {
    height: 34,
    justifyContent: 'center',
  },
  track: {
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.line,
    marginHorizontal: 7,
  },
  fill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    borderRadius: 2,
    backgroundColor: colors.ink,
  },
  tick: {
    position: 'absolute',
    top: -4,
    width: 2,
    height: 10,
    marginLeft: -1,
    borderRadius: 1,
    opacity: 0.9,
  },
  thumb: {
    position: 'absolute',
    top: -6,
    width: 16,
    height: 16,
    marginLeft: -8,
    borderRadius: 8,
    backgroundColor: colors.surface,
    borderWidth: 2.5,
    borderColor: colors.ink,
    ...shadow.soft,
  },
  bottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  playButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pauseIcon: {
    flexDirection: 'row',
    gap: 4,
  },
  pauseBar: {
    width: 4,
    height: 15,
    borderRadius: 2,
    backgroundColor: colors.onInk,
  },
  pressed: {
    opacity: 0.7,
  },
  speeds: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    gap: 2,
  },
  speed: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 0,
    minWidth: 0,
    height: 28,
    borderRadius: radius.full,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  speedSelected: {
    backgroundColor: colors.ink,
  },
  speedText: {
    color: colors.muted,
    fontSize: 11.5,
    lineHeight: 14,
    letterSpacing: 0,
    textAlign: 'center',
  },
  speedTextSelected: {
    color: colors.onInk,
  },
})
