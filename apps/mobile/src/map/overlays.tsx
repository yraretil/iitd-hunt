import React, { useCallback, useMemo, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, { runOnJS } from 'react-native-reanimated'
import {
  Circle as NativeCircle,
  Marker as NativeMarker,
  Polyline as NativePolyline,
} from 'react-native-maps'
import Svg, { Circle as SvgCircle } from 'react-native-svg'
import type { Circle, LatLng } from '@den/shared'
import { destination, distanceM } from '@den/shared'
import * as Haptics from 'expo-haptics'

import { AppText } from '../ui/Text'
import { colors, radius as radii, shadow } from '../ui/tokens'
import { useMapKind } from './context'
import { fromNative, toNative } from './native'
import { MapViewport, metresPerPixel, project, unproject } from './projection'
import { useMarkerTracks } from './useMarkerTracks'

/** Rough height of a one-line label pill; used to hang labels above a point. */
const LABEL_PILL_HEIGHT = 28

/** Segment count for dashed native rings (a Circle cannot dash on Android). */
const RING_SEGMENTS = 96

type CircleProps = {
  circle: Circle
  viewport: MapViewport
  stroke?: string
  fill?: string
  strokeWidth?: number
  dashed?: boolean
  dashPattern?: number[]
  zIndex?: number
}

function ringOf(circle: Circle): { latitude: number; longitude: number }[] {
  const points: { latitude: number; longitude: number }[] = []
  for (let index = 0; index < RING_SEGMENTS; index += 1) {
    points.push(toNative(destination(circle.center, (index * 360) / RING_SEGMENTS, circle.radius)))
  }
  const first = points[0]
  if (first) points.push(first)
  return points
}

/**
 * Native circles are drawn by the map itself, so they stay glued to their
 * coordinates through pans and pinches. Android has no dashed Circle, so a
 * dashed stroke is traced with a dashed Polyline ring instead.
 */
function NativeMapCircle({
  circle,
  stroke,
  fill,
  strokeWidth,
  pattern,
  zIndex,
}: {
  circle: Circle
  stroke: string
  fill: string
  strokeWidth: number
  pattern: number[] | null
  zIndex: number
}) {
  const ring = useMemo(
    () => (pattern ? ringOf(circle) : null),
    [circle.center.lat, circle.center.lng, circle.radius, pattern !== null],
  )
  return (
    <>
      <NativeCircle
        center={toNative(circle.center)}
        radius={circle.radius}
        strokeColor={pattern ? 'transparent' : stroke === 'none' ? undefined : stroke}
        strokeWidth={pattern ? 0 : strokeWidth}
        fillColor={fill === 'none' ? undefined : fill}
        zIndex={zIndex}
      />
      {pattern && ring ? (
        <NativePolyline
          coordinates={ring}
          strokeColor={stroke}
          strokeWidth={strokeWidth}
          lineDashPattern={pattern}
          lineCap="butt"
          lineJoin="round"
          zIndex={zIndex}
        />
      ) : null}
    </>
  )
}

function TiledMapCircle({
  circle,
  viewport,
  stroke,
  fill,
  strokeWidth,
  pattern,
}: {
  circle: Circle
  viewport: MapViewport
  stroke: string
  fill: string
  strokeWidth: number
  pattern: number[] | null
}) {
  const center = project(circle.center, viewport)
  const mpp = metresPerPixel(circle.center.lat, viewport.zoom)
  return (
    <Svg pointerEvents="none" style={[StyleSheet.absoluteFill, { overflow: 'visible' }]}>
      <SvgCircle
        cx={center.x}
        cy={center.y}
        r={circle.radius / mpp}
        stroke={stroke}
        strokeWidth={strokeWidth}
        strokeDasharray={pattern ? pattern.join(' ') : undefined}
        fill={fill}
      />
    </Svg>
  )
}

export function MapCircle({
  circle,
  viewport,
  stroke = colors.coral,
  fill = 'rgba(242,101,79,0.10)',
  strokeWidth = 2,
  dashed = false,
  dashPattern,
  zIndex = 0,
}: CircleProps) {
  const kind = useMapKind()
  const pattern = dashPattern ?? (dashed ? [8, 8] : null)
  if (kind === 'google') {
    return (
      <NativeMapCircle
        circle={circle}
        stroke={stroke}
        fill={fill}
        strokeWidth={strokeWidth}
        pattern={pattern}
        zIndex={zIndex}
      />
    )
  }
  return (
    <TiledMapCircle
      circle={circle}
      viewport={viewport}
      stroke={stroke}
      fill={fill}
      strokeWidth={strokeWidth}
      pattern={pattern}
    />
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
  const kind = useMapKind()
  if (kind === 'google') {
    return (
      <NativeCircle
        center={toNative(point)}
        radius={Math.max(10, accuracy)}
        fillColor="rgba(14,152,170,0.10)"
        strokeWidth={0}
      />
    )
  }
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
  zIndex = 0,
}: {
  circle: Circle
  viewport: MapViewport
  zIndex?: number
}) {
  const kind = useMapKind()
  const ring = useMemo(
    () => (kind === 'google' ? ringOf(circle) : null),
    [circle.center.lat, circle.center.lng, circle.radius, kind],
  )
  if (kind === 'google') {
    return (
      <>
        <NativeCircle
          center={toNative(circle.center)}
          radius={circle.radius * 1.05}
          fillColor="rgba(242,101,79,0.055)"
          strokeWidth={0}
          zIndex={zIndex}
        />
        <NativeCircle
          center={toNative(circle.center)}
          radius={circle.radius}
          fillColor="rgba(242,101,79,0.04)"
          strokeWidth={0}
          zIndex={zIndex}
        />
        {ring ? (
          <NativePolyline
            coordinates={ring}
            strokeColor="rgba(242,101,79,0.52)"
            strokeWidth={1.4}
            lineDashPattern={[5, 7]}
            lineCap="butt"
            lineJoin="round"
            zIndex={zIndex}
          />
        ) : null}
        <NativeCircle
          center={toNative(circle.center)}
          radius={circle.radius * 0.62}
          strokeColor="rgba(242,101,79,0.18)"
          strokeWidth={1}
          fillColor="rgba(242,101,79,0.035)"
          zIndex={zIndex}
        />
      </>
    )
  }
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

/** Distance from the anchor point to the bottom of a label pill. */
function labelGap(offsetY: number): number {
  return Math.max(2, -offsetY - LABEL_PILL_HEIGHT)
}

/**
 * A floating pill anchored to a map point, hung above it by a Marker so the
 * map moves it natively. The TileMap fallback keeps the projected, clamped
 * view version (labels can no longer be clamped to the screen on Google).
 */
function NativeMapLabel({
  point,
  text,
  tone,
  background,
  offsetY,
  maxWidth,
}: {
  point: LatLng
  text: string
  tone: string
  background: string
  offsetY: number
  maxWidth: number
}) {
  return (
    <NativeMarker
      coordinate={toNative(point)}
      anchor={{ x: 0.5, y: 1 }}
      tracksViewChanges
      tappable={false}
      zIndex={30}
    >
      <View style={[styles.nativeLabelFrame, { paddingBottom: labelGap(offsetY) }]}>
        <View style={[styles.nativeMapLabel, { backgroundColor: background, maxWidth }]}>
          <AppText
            variant="small"
            numberOfLines={1}
            style={[styles.mapLabelText, { color: tone }]}
          >
            {text}
          </AppText>
        </View>
      </View>
    </NativeMarker>
  )
}

function TiledMapLabel({
  point,
  viewport,
  text,
  tone,
  background,
  offsetY,
  maxWidth,
}: {
  point: LatLng
  viewport: MapViewport
  text: string
  tone: string
  background: string
  offsetY: number
  maxWidth: number
}) {
  const position = project(point, viewport)
  const left = Math.max(8, Math.min(viewport.width - maxWidth - 8, position.x - maxWidth / 2))
  const top = Math.max(8, Math.min(viewport.height - 40, position.y + offsetY))
  return (
    <View
      pointerEvents="none"
      style={[styles.mapLabel, { left, top, maxWidth, backgroundColor: background }]}
    >
      <AppText variant="small" numberOfLines={1} style={[styles.mapLabelText, { color: tone }]}>
        {text}
      </AppText>
    </View>
  )
}

export function MapLabel({
  point,
  viewport,
  text,
  tone = colors.ink,
  background = colors.surface,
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
  const kind = useMapKind()
  if (kind === 'google') {
    return (
      <NativeMapLabel
        point={point}
        text={text}
        tone={tone}
        background={background}
        offsetY={offsetY}
        maxWidth={maxWidth}
      />
    )
  }
  return (
    <TiledMapLabel
      point={point}
      viewport={viewport}
      text={text}
      tone={tone}
      background={background}
      offsetY={offsetY}
      maxWidth={maxWidth}
    />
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

/**
 * Custom marker views are snapshotted on Android. Tracking (and the key that
 * resumes it) lives in its own hook — see useMarkerTracks.
 */
function NativeMapMarker({
  point,
  color,
  label,
  kind,
  size,
  labelColor,
}: {
  point: LatLng
  color: string
  label?: string
  kind: MarkerProps['kind']
  size: number
  labelColor: string
}) {
  const isMe = kind === 'me'
  const tracks = useMarkerTracks(`${color}|${size}|${isMe}`)
  return (
    <>
      {label ? (
        <NativeMapLabel
          point={point}
          text={label}
          tone={labelColor}
          background={colors.surface}
          offsetY={-(size / 2 + 44)}
          maxWidth={160}
        />
      ) : null}
      <NativeMarker
        coordinate={toNative(point)}
        anchor={{ x: 0.5, y: 0.5 }}
        tracksViewChanges={tracks}
        tappable={false}
        zIndex={20}
      >
        <View style={styles.markerFrame}>
          <View
            style={[
              styles.dot,
              {
                width: size,
                height: size,
                borderRadius: size / 2,
                backgroundColor: isMe ? colors.surface : color,
                borderColor: isMe ? colors.ink : colors.surface,
                borderWidth: isMe ? 3 : 2.5,
              },
              shadow.soft,
            ]}
          >
            {isMe ? <View style={[styles.dotInner, { backgroundColor: color }]} /> : null}
          </View>
        </View>
      </NativeMarker>
    </>
  )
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
  const mapKind = useMapKind()
  if (mapKind === 'google') {
    return (
      <NativeMapMarker
        point={point}
        color={color}
        label={label}
        kind={kind}
        size={size}
        labelColor={labelColor}
      />
    )
  }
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
            <AppText
              variant="small"
              style={[styles.labelText, { color: labelColor }]}
              numberOfLines={1}
            >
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
            transform: [
              { translateX: position.x - size / 2 },
              { translateY: position.y - size / 2 },
            ],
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
              backgroundColor: isMe ? colors.surface : color,
              borderColor: isMe ? colors.ink : colors.surface,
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

/** Structural drag event (react-native-maps event types are duplicated). */
type MarkerDragCoordinateEvent = {
  nativeEvent: { coordinate: { latitude: number; longitude: number } }
}

/**
 * Host play-area editor on the Google map: two draggable Markers move and
 * resize the play circle natively, so the handles stay on their coordinates
 * while the map is panned. The radius pill rides with the edge handle.
 */
function NativePlayAreaEditor({
  circle,
  onChange,
  minRadius = 100,
  maxRadius = 5000,
  accent = colors.coral,
}: EditorProps) {
  const [drag, setDrag] = useState<{ kind: 'centre' | 'radius'; coordinate: LatLng } | null>(null)
  const start = useRef<Circle>(circle)
  const centreCoordinate = drag?.kind === 'centre' ? drag.coordinate : circle.center
  const edge = destination(circle.center, 45, circle.radius)
  const edgeCoordinate = drag?.kind === 'radius' ? drag.coordinate : edge
  const centreTracks = useMarkerTracks(`${accent}|centre`)

  const begin = useCallback(() => {
    start.current = circle
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
  }, [circle])

  const moveCentre = useCallback(
    (coordinate: LatLng) => {
      setDrag({ kind: 'centre', coordinate })
      onChange({ center: coordinate, radius: start.current.radius })
    },
    [onChange],
  )

  const moveRadius = useCallback(
    (coordinate: LatLng) => {
      setDrag({ kind: 'radius', coordinate })
      const metres = distanceM(start.current.center, coordinate)
      const nextRadius = Math.min(maxRadius, Math.max(minRadius, Math.round(metres / 5) * 5))
      onChange({ center: start.current.center, radius: nextRadius })
    },
    [maxRadius, minRadius, onChange],
  )

  const onCentreDrag = useCallback(
    (event: MarkerDragCoordinateEvent) => moveCentre(fromNative(event.nativeEvent.coordinate)),
    [moveCentre],
  )

  const onRadiusDrag = useCallback(
    (event: MarkerDragCoordinateEvent) => moveRadius(fromNative(event.nativeEvent.coordinate)),
    [moveRadius],
  )

  const onCentreDragEnd = useCallback(
    (event: MarkerDragCoordinateEvent) => {
      moveCentre(fromNative(event.nativeEvent.coordinate))
      setDrag(null)
    },
    [moveCentre],
  )

  const onRadiusDragEnd = useCallback(
    (event: MarkerDragCoordinateEvent) => {
      moveRadius(fromNative(event.nativeEvent.coordinate))
      setDrag(null)
    },
    [moveRadius],
  )

  return (
    <>
      <NativeCircle
        center={toNative(circle.center)}
        radius={circle.radius}
        strokeColor={accent}
        strokeWidth={2}
        fillColor="rgba(242,101,79,0.09)"
      />

      <NativeMarker
        coordinate={toNative(centreCoordinate)}
        anchor={{ x: 0.5, y: 0.5 }}
        draggable
        onDragStart={begin}
        onDrag={onCentreDrag}
        onDragEnd={onCentreDragEnd}
        tracksViewChanges={centreTracks}
        zIndex={20}
      >
        <View style={styles.handleFrame}>
          <View style={[styles.centreMarker, shadow.floating]}>
            <View style={[styles.centreDot, { backgroundColor: accent }]} />
          </View>
        </View>
      </NativeMarker>

      <NativeMarker
        coordinate={toNative(edgeCoordinate)}
        anchor={{ x: 0.5, y: 0.5 }}
        draggable
        onDragStart={begin}
        onDrag={onRadiusDrag}
        onDragEnd={onRadiusDragEnd}
        tracksViewChanges={false}
        zIndex={21}
      >
        <View style={styles.handleFrame}>
          <View style={[styles.radiusHandleInner, shadow.floating]}>
            <View style={[styles.radiusGrip, { backgroundColor: accent }]} />
          </View>
        </View>
      </NativeMarker>

    </>
  )
}

/**
 * Host play-area editor for the raster fallback: drag the white centre puck to
 * move, drag the labelled edge puck to resize. Both convert screen pixels
 * through the map projection (the fallback map only commits after a gesture,
 * so these handles never fight a moving map).
 */
function TiledPlayAreaEditor({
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
            style={[
              styles.radiusHandle,
              { transform: [{ translateX: handle.x - 28 }, { translateY: handle.y - 28 }] },
            ]}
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

export function PlayAreaEditor(props: EditorProps) {
  const kind = useMapKind()
  if (kind === 'google') return <NativePlayAreaEditor {...props} />
  return <TiledPlayAreaEditor {...props} />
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
    backgroundColor: colors.surface,
    maxWidth: 150,
    ...shadow.soft,
  },
  labelText: {
    fontWeight: '600',
  },
  markerFrame: {
    padding: 6,
  },
  nativeLabelFrame: {
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingTop: 8,
  },
  handleFrame: {
    padding: 8,
  },
  centreMarker: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  centreHandle: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.surface,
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
    backgroundColor: colors.surface,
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
  radiusLabelNative: {
    minWidth: 84,
    backgroundColor: colors.ink,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radii.full,
    alignItems: 'center',
  },
  nativeRadiusLabelFrame: {
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingTop: 8,
    paddingBottom: 40,
  },
  radiusLabelText: {
    color: colors.onInk,
    fontSize: 13,
  },
  mapLabel: {
    position: 'absolute',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.full,
    ...shadow.soft,
  },
  nativeMapLabel: {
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
