import React, { useCallback, useRef } from 'react'
import { StyleSheet, View } from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, { runOnJS } from 'react-native-reanimated'
import Svg, { Circle as SvgCircle } from 'react-native-svg'
import type { Circle, LatLng } from '@den/shared'
import { destination } from '@den/shared'
import * as Haptics from 'expo-haptics'

import { AppText } from '../ui/Text'
import { colors, radius as radii, shadow } from '../ui/tokens'
import { MapViewport, metresPerPixel, project, unproject } from './projection'

export function MapCircle({
  circle,
  viewport,
  stroke = colors.coral,
  fill = 'rgba(242,101,79,0.10)',
  strokeWidth = 2,
  dashed = false,
}: {
  circle: Circle
  viewport: MapViewport
  stroke?: string
  fill?: string
  strokeWidth?: number
  dashed?: boolean
}) {
  const center = project(circle.center, viewport)
  const mpp = metresPerPixel(circle.center.lat, viewport.zoom)
  const radiusPx = circle.radius / mpp
  return (
    <Svg pointerEvents="none" style={[StyleSheet.absoluteFill, { overflow: 'visible' }]}>
      <SvgCircle
        cx={center.x}
        cy={center.y}
        r={radiusPx}
        stroke={stroke}
        strokeWidth={strokeWidth}
        strokeDasharray={dashed ? '8 8' : undefined}
        fill={fill}
      />
    </Svg>
  )
}

export function AccuracyCircle({
  point,
  accuracy,
  viewport,
}: {
  point: LatLng
  accuracy: number
  viewport: MapViewport
}) {
  const center = project(point, viewport)
  const mpp = metresPerPixel(point.lat, viewport.zoom)
  return (
    <Svg pointerEvents="none" style={StyleSheet.absoluteFill}>
      <SvgCircle
        cx={center.x}
        cy={center.y}
        r={Math.max(10, accuracy / mpp)}
        fill="rgba(14,152,170,0.10)"
        stroke="none"
      />
    </Svg>
  )
}

/**
 * A hider blob: deliberately fuzzy. Soft fill, a faint dashed ring and an
 * inner haze read as "somewhere in here" without looking like a hard target.
 * No name and no marker is ever drawn inside it.
 */
export const BlobCircle = React.memo(function BlobCircle({
  circle,
  viewport,
}: {
  circle: Circle
  viewport: MapViewport
}) {
  const center = project(circle.center, viewport)
  const mpp = metresPerPixel(circle.center.lat, viewport.zoom)
  const radiusPx = circle.radius / mpp
  return (
    <Svg pointerEvents="none" style={[StyleSheet.absoluteFill, { overflow: 'visible' }]}>
      <SvgCircle cx={center.x} cy={center.y} r={radiusPx * 1.05} fill="rgba(242,101,79,0.055)" />
      <SvgCircle
        cx={center.x}
        cy={center.y}
        r={radiusPx}
        stroke="rgba(242,101,79,0.52)"
        strokeWidth={1.4}
        strokeDasharray="5 7"
        fill="rgba(242,101,79,0.04)"
      />
      <SvgCircle
        cx={center.x}
        cy={center.y}
        r={radiusPx * 0.62}
        stroke="rgba(242,101,79,0.18)"
        strokeWidth={1}
        fill="rgba(242,101,79,0.035)"
      />
    </Svg>
  )
})

/** A small floating pill anchored to a map point; clamped to the viewport. */
export function MapLabel({
  point,
  viewport,
  text,
  tone = colors.ink,
  background = colors.white,
  offsetY = -10,
  maxWidth = 196,
}: {
  point: LatLng
  viewport: MapViewport
  text: string
  tone?: string
  background?: string
  offsetY?: number
  maxWidth?: number
}) {
  const position = project(point, viewport)
  const left = Math.max(8, Math.min(viewport.width - maxWidth - 8, position.x - maxWidth / 2))
  const top = Math.max(8, Math.min(viewport.height - 40, position.y + offsetY))
  return (
    <View pointerEvents="none" style={[styles.mapLabel, { left, top, maxWidth, backgroundColor: background }]}>
      <AppText variant="small" numberOfLines={1} style={[styles.mapLabelText, { color: tone }]}>
        {text}
      </AppText>
    </View>
  )
}

type MarkerProps = {
  point: LatLng
  viewport: MapViewport
  color?: string
  label?: string
  sublabel?: string
  kind?: 'me' | 'denner' | 'hider' | 'spectator' | 'plain'
  size?: number
  labelColor?: string
}

/** Floating map marker: a crisp dot with an optional white label pill. */
export function MapMarker({
  point,
  viewport,
  color = colors.ink,
  label,
  kind = 'plain',
  size = 18,
  labelColor = colors.ink,
}: MarkerProps) {
  const position = project(point, viewport)
  const isMe = kind === 'me'
  return (
    <>
      {label ? (
        <View
          pointerEvents="none"
          style={[
            styles.labelAnchor,
            {
              left: position.x - 80,
              top: position.y - size / 2 - 38,
            },
          ]}
        >
          <View style={styles.labelPill}>
            <AppText variant="small" style={[styles.labelText, { color: labelColor }]} numberOfLines={1}>
              {label}
            </AppText>
          </View>
        </View>
      ) : null}
      <View
        pointerEvents="none"
        style={[
          styles.dotAnchor,
          {
            width: size,
            height: size,
            transform: [{ translateX: position.x - size / 2 }, { translateY: position.y - size / 2 }],
          },
        ]}
      >
        <View
          style={[
            styles.dot,
            {
              width: size,
              height: size,
              borderRadius: size / 2,
              backgroundColor: isMe ? colors.white : color,
              borderColor: isMe ? colors.ink : colors.white,
              borderWidth: isMe ? 3 : 2.5,
            },
            shadow.soft,
          ]}
        >
          {isMe ? <View style={[styles.dotInner, { backgroundColor: color }]} /> : null}
        </View>
      </View>
    </>
  )
}

type EditorProps = {
  circle: Circle
  viewport: MapViewport
  onChange: (circle: Circle) => void
  minRadius?: number
  maxRadius?: number
  accent?: string
}

/**
 * Host play-area editor: drag the white centre puck to move, drag the labelled
 * edge puck to resize. Both convert screen pixels through the map projection.
 */
export function PlayAreaEditor({
  circle,
  viewport,
  onChange,
  minRadius = 100,
  maxRadius = 5000,
  accent = colors.coral,
}: EditorProps) {
  const startCircle = useRef<Circle>(circle)
  const centre = project(circle.center, viewport)
  const mpp = metresPerPixel(circle.center.lat, viewport.zoom)
  const radiusPx = circle.radius / mpp
  const handle = project(destination(circle.center, 45, circle.radius), viewport)

  const capture = useCallback(() => {
    startCircle.current = circle
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
  }, [circle])

  const moveCentre = useCallback(
    (dx: number, dy: number) => {
      const start = project(startCircle.current.center, viewport)
      const next = unproject({ x: start.x + dx, y: start.y + dy }, viewport)
      onChange({ center: next, radius: startCircle.current.radius })
    },
    [onChange, viewport],
  )

  const moveRadius = useCallback(
    (dx: number, dy: number) => {
      const startCenter = project(startCircle.current.center, viewport)
      const startEdge = project(
        destination(startCircle.current.center, 45, startCircle.current.radius),
        viewport,
      )
      const target = { x: startEdge.x + dx, y: startEdge.y + dy }
      const px = Math.hypot(target.x - startCenter.x, target.y - startCenter.y)
      const metres = px * metresPerPixel(startCircle.current.center.lat, viewport.zoom)
      const nextRadius = Math.min(maxRadius, Math.max(minRadius, Math.round(metres / 5) * 5))
      onChange({ center: startCircle.current.center, radius: nextRadius })
    },
    [maxRadius, minRadius, onChange, viewport],
  )

  const centreGesture = React.useMemo(
    () =>
      Gesture.Pan()
        .minDistance(0)
        .onBegin(() => runOnJS(capture)())
        .onUpdate((event) => runOnJS(moveCentre)(event.translationX, event.translationY)),
    [capture, moveCentre],
  )

  const radiusGesture = React.useMemo(
    () =>
      Gesture.Pan()
        .minDistance(0)
        .onBegin(() => runOnJS(capture)())
        .onUpdate((event) => runOnJS(moveRadius)(event.translationX, event.translationY)),
    [capture, moveRadius],
  )

  return (
    <>
      <MapCircle circle={circle} viewport={viewport} stroke={accent} fill="rgba(242,101,79,0.09)" />
      <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
        <GestureDetector gesture={centreGesture}>
          <Animated.View
            style={[
              styles.centreHandle,
              shadow.floating,
              { transform: [{ translateX: centre.x - 28 }, { translateY: centre.y - 28 }] },
            ]}
          >
            <View style={[styles.centreDot, { backgroundColor: accent }]} />
          </Animated.View>
        </GestureDetector>

        <GestureDetector gesture={radiusGesture}>
          <Animated.View
            style={[styles.radiusHandle, { transform: [{ translateX: handle.x - 28 }, { translateY: handle.y - 28 }] }]}
          >
            <View style={[styles.radiusHandleInner, shadow.floating]}>
              <View style={[styles.radiusGrip, { backgroundColor: accent }]} />
            </View>
            <View style={styles.radiusLabel}>
              <AppText variant="monoSmall" numberOfLines={1} style={styles.radiusLabelText}>
                {Math.round(circle.radius)} m
              </AppText>
            </View>
          </Animated.View>
        </GestureDetector>
      </View>
    </>
  )
}

const styles = StyleSheet.create({
  dotAnchor: {
    position: 'absolute',
    left: 0,
    top: 0,
  },
  labelAnchor: {
    position: 'absolute',
    width: 160,
    alignItems: 'center',
  },
  dot: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  dotInner: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  labelPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radii.full,
    backgroundColor: colors.white,
    maxWidth: 150,
    ...shadow.soft,
  },
  labelText: {
    fontWeight: '600',
  },
  centreHandle: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centreDot: {
    width: 18,
    height: 18,
    borderRadius: 9,
  },
  radiusHandle: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: 56,
    height: 56,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radiusHandleInner: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radiusGrip: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  radiusLabel: {
    position: 'absolute',
    bottom: 52,
    left: -14,
    minWidth: 84,
    backgroundColor: colors.ink,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radii.full,
    alignItems: 'center',
  },
  radiusLabelText: {
    color: colors.white,
    fontSize: 13,
  },
  mapLabel: {
    position: 'absolute',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.full,
    ...shadow.soft,
  },
  mapLabelText: {
    fontWeight: '600',
    textAlign: 'center',
  },
})
