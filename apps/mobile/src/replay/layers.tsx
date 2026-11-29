import React, { memo, useMemo } from 'react'
import { StyleSheet } from 'react-native'
import {
  Circle as NativeCircle,
  Polygon as NativePolygon,
  Polyline as NativePolyline,
} from 'react-native-maps'
import Svg, {
  Circle as SvgCircle,
  Polyline,
  Rect,
} from 'react-native-svg'
import type { Circle, LatLng } from '@den/shared'
import {
  activeBlackoutAt,
  animatedZoneAt,
  blobsAt,
  flagsAt,
  isEliminatedAt,
  lockAt,
  nextZoneAt,
  roleAtEvent,
  sampleTrack,
} from '@den/shared'
import type { IndexedReplayPlayer, ReplayIndex } from '@den/shared'

import { colors, withAlpha } from '../ui/tokens'
import { useMapKind } from '../map/context'
import { toNative, withOpacity } from '../map/native'
import { MapCircle } from '../map/overlays'
import { MapViewport, metresPerPixel, project, unproject } from '../map/projection'
import { ReplayHeads, type ReplayHeadModel } from './heads'
import { usePlayback } from './playback'

const PATH_COLOR = {
  hider: colors.cyan,
  denner: colors.coral,
  spectator: colors.faint,
} as const

const PATH_OPACITY = {
  hider: 0.6,
  denner: 0.72,
  spectator: 0.22,
} as const

/** Full real paths, coloured by the role held at each stretch. */
export const ReplayStaticLayer = memo(function ReplayStaticLayer({
  index,
  viewport,
}: {
  index: ReplayIndex
  viewport: MapViewport
}) {
  const kind = useMapKind()
  if (viewport.width <= 0 || viewport.height <= 0) return null
  const playArea = index.doc.settings.playArea

  if (kind === 'google') {
    return (
      <>
        {playArea ? (
          <NativeCircle
            center={toNative(playArea.center)}
            radius={playArea.radius}
            strokeColor={withAlpha(colors.ink, 0.14)}
            strokeWidth={1.5}
            fillColor="transparent"
            zIndex={-1500}
          />
        ) : null}
        {index.players.flatMap((player) =>
          player.paths.map((path, pathIndex) => {
            if (path.points.length === 0) return null
            const key = `${player.info.id}-${pathIndex}`
            const color = withOpacity(PATH_COLOR[path.role], PATH_OPACITY[path.role])
            if (path.points.length === 1) {
              const point = path.points[0]
              if (!point) return null
              return (
                <NativeCircle
                  key={key}
                  center={toNative(point)}
                  radius={1.6 * metresPerPixel(point.lat, viewport.zoom)}
                  fillColor={color}
                  strokeWidth={0}
                  zIndex={-2000}
                />
              )
            }
            return (
              <NativePolyline
                key={key}
                coordinates={path.points.map(toNative)}
                strokeColor={color}
                strokeWidth={path.role === 'spectator' ? 1.2 : 2}
                lineJoin="round"
                lineCap="round"
                zIndex={-2000}
              />
            )
          }),
        )}
      </>
    )
  }

  return (
    <Svg
      pointerEvents="none"
      width={viewport.width}
      height={viewport.height}
      style={[StyleSheet.absoluteFill, { overflow: 'visible' }]}
    >
      {playArea ? (
        <SvgCircle
          cx={project(playArea.center, viewport).x}
          cy={project(playArea.center, viewport).y}
          r={playArea.radius / metresPerPixel(playArea.center.lat, viewport.zoom)}
          stroke={withAlpha(colors.ink, 0.14)}
          strokeWidth={1.5}
          fill="none"
        />
      ) : null}
      {index.players.flatMap((player) =>
        player.paths.map((path, pathIndex) => {
          if (path.points.length === 0) return null
          const screen = path.points.map((sample) => project(sample, viewport))
          const key = `${player.info.id}-${pathIndex}`
          if (screen.length === 1) {
            const point = screen[0]
            return point ? (
              <SvgCircle
                key={key}
                cx={point.x}
                cy={point.y}
                r={1.6}
                fill={PATH_COLOR[path.role]}
                opacity={PATH_OPACITY[path.role]}
              />
            ) : null
          }
          return (
            <Polyline
              key={key}
              points={screen.map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(' ')}
              stroke={PATH_COLOR[path.role]}
              strokeWidth={path.role === 'spectator' ? 1.2 : 2}
              strokeLinejoin="round"
              strokeLinecap="round"
              fill="none"
              opacity={PATH_OPACITY[path.role]}
            />
          )
        }),
      )}
    </Svg>
  )
})

function circlePx(circle: Circle, viewport: MapViewport): { cx: number; cy: number; r: number } {
  const center = project(circle.center, viewport)
  return {
    cx: center.x,
    cy: center.y,
    r: circle.radius / metresPerPixel(circle.center.lat, viewport.zoom),
  }
}

function positionAt(player: IndexedReplayPlayer, t: number): LatLng | null {
  if (!player.track) return null
  return sampleTrack(player.track, t)?.point ?? null
}

type ReplayShape = {
  key: string
  circle: Circle
  stroke?: string
  fill?: string
  strokeWidth?: number
  dashPattern?: number[]
  zIndex?: number
}

/**
 * Dark veil during a blackout. On the Google map this is a native polygon
 * covering several screens, so it pans with the map instead of hanging in
 * screen space; it sits under the dynamic circles (zIndex) and under markers.
 */
function dimRing(viewport: MapViewport) {
  const width = Math.max(200, viewport.width)
  const height = Math.max(200, viewport.height)
  return [
    unproject({ x: -width * 4, y: -height * 4 }, viewport),
    unproject({ x: width * 5, y: -height * 4 }, viewport),
    unproject({ x: width * 5, y: height * 5 }, viewport),
    unproject({ x: -width * 4, y: height * 5 }, viewport),
  ].map(toNative)
}

/**
 * Everything that changes with playback time: zone, blackout, locks, blobs,
 * decoys, tag pulses, flags and player heads. Shapes are native children on
 * the Google map and a single SVG in the raster fallback.
 */
export function ReplayDynamicLayer({
  index,
  viewport,
  meId,
}: {
  index: ReplayIndex
  viewport: MapViewport
  meId: string | null
}) {
  const t = usePlayback((state) => state.t)
  const kind = useMapKind()
  const dim = useMemo(() => (viewport.width > 0 ? dimRing(viewport) : []), [viewport])
  if (viewport.width <= 0 || viewport.height <= 0) return null
  const blackout = activeBlackoutAt(index, t)
  const zone = animatedZoneAt(index, t)
  const next = nextZoneAt(index, t)
  const showCountCircles = index.huntAt !== null && t < index.huntAt
  const freezeActive = blackout !== null && t < blackout.freezeUntil

  const heads: ReplayHeadModel[] = []

  for (const player of index.players) {
    const eliminated = isEliminatedAt(player, t)
    const pos = positionAt(player, t)
    if (!pos) continue
    if (eliminated) {
      // Keep a ghost for a few seconds after elimination, then drop it.
      const at = player.eliminations[0]?.t ?? 0
      if (t - at > 12_000) continue
    }
    heads.push({
      id: player.info.id,
      name: player.info.name,
      role: roleAtEvent(player, t),
      position: pos,
      eliminated,
      me: player.info.id === meId,
    })
  }

  // Manhunt: draw the blob centres denners actually saw, not a re-simulation.
  const blobs = blackout
    ? []
    : blobsAt(index, t).filter((blob) => {
        const owner = index.byId.get(blob.hiderId)
        return Boolean(
          owner && roleAtEvent(owner, t) === 'hider' && !isEliminatedAt(owner, t),
        )
      })
  const decoys = blackout
    ? []
    : index.decoys.filter((decoy) => {
        if (decoy.kind !== 'blob') return false
        const owner = index.byId.get(decoy.hiderId)
        if (!owner) return false
        return (
          t >= decoy.startAt &&
          t < decoy.until &&
          !isEliminatedAt(owner, t) &&
          roleAtEvent(owner, t) === 'hider'
        )
      })

  const shapes: ReplayShape[] = []

  if (zone) {
    shapes.push({
      key: 'zone',
      circle: zone,
      stroke: withAlpha(colors.ink, 0.55),
      strokeWidth: 2.5,
      fill: withAlpha(colors.ink, 0.02),
      zIndex: 1,
    })
  }
  if (next) {
    shapes.push({
      key: 'next',
      circle: next.circle,
      stroke: colors.cyan,
      strokeWidth: 2,
      dashPattern: [9, 8],
      fill: 'rgba(14,152,170,0.03)',
      zIndex: 2,
    })
  }
  if (showCountCircles) {
    for (const entry of index.countCircles) {
      shapes.push({
        key: `count-${entry.dennerId}`,
        circle: entry.circle,
        stroke: colors.coral,
        strokeWidth: 1.4,
        dashPattern: [4, 6],
        fill: 'rgba(242,101,79,0.06)',
        zIndex: 3,
      })
    }
  }
  if (freezeActive && blackout) {
    for (const entry of blackout.freezeCircles) {
      shapes.push({
        key: `freeze-${entry.dennerId}`,
        circle: entry.circle,
        stroke: colors.cyan,
        strokeWidth: 2,
        dashPattern: [7, 6],
        fill: 'rgba(14,152,170,0.09)',
        zIndex: 4,
      })
    }
  }
  for (const blob of blobs) {
    shapes.push({
      key: `blob-${blob.id}`,
      circle: blob.circle,
      stroke: 'rgba(242,101,79,0.5)',
      strokeWidth: 1.3,
      dashPattern: [5, 7],
      fill: 'rgba(242,101,79,0.04)',
      zIndex: 5,
    })
  }
  for (const decoy of decoys) {
    shapes.push({
      key: `decoy-${decoy.id}`,
      circle: { center: decoy.center, radius: decoy.radius },
      stroke: 'rgba(242,101,79,0.6)',
      strokeWidth: 1.5,
      dashPattern: [4, 8],
      fill: 'rgba(242,101,79,0.05)',
      zIndex: 6,
    })
  }
  for (const player of index.players) {
    const role = roleAtEvent(player, t)
    if (role !== 'hider') continue
    const lock = lockAt(player, t)
    if (!lock) continue
    if (lock.blob && !blackout) {
      shapes.push({
        key: `lock-blob-${player.info.id}`,
        circle: lock.blob,
        stroke: 'rgba(242,101,79,0.5)',
        strokeWidth: 1.3,
        dashPattern: [5, 7],
        fill: 'rgba(242,101,79,0.04)',
        zIndex: 7,
      })
    }
    if (lock.circle) {
      shapes.push({
        key: `lock-${player.info.id}`,
        circle: lock.circle,
        stroke: colors.cyan,
        strokeWidth: 1.8,
        fill: 'rgba(14,152,170,0.11)',
        zIndex: 7,
      })
    }
  }

  // Active tag pulse around the hider being tagged. Pinned to the tag point.
  for (const tag of index.tags) {
    if (t < tag.at || t >= tag.at + 2_600) continue
    const player = index.byId.get(tag.hiderId)
    const pos = player ? positionAt(player, tag.at) : null
    if (!pos) continue
    const progress = Math.min(1, (t - tag.at) / 2_600)
    const radiusM = 6 + 26 * progress
    shapes.push({
      key: `tag-${tag.tagId}`,
      circle: { center: pos, radius: radiusM },
      stroke: `rgba(242,101,79,${1 - progress * 0.75})`,
      strokeWidth: 2.4 * (1 - progress) + 0.6,
      fill: 'none',
      zIndex: 8,
    })
  }

  // Active anti-cheat flags sit on the player's last known point.
  for (const player of index.players) {
    if (flagsAt(player, t).length === 0) continue
    const pos = positionAt(player, t)
    if (!pos) continue
    const mpp = metresPerPixel(pos.lat, viewport.zoom)
    shapes.push({
      key: `flag-${player.info.id}`,
      circle: { center: pos, radius: 12 * mpp },
      stroke: colors.amber,
      strokeWidth: 2,
      fill: 'rgba(180,122,36,0.12)',
      zIndex: 9,
    })
    shapes.push({
      key: `flag-dot-${player.info.id}`,
      circle: { center: pos, radius: 2.4 * mpp },
      stroke: 'none',
      strokeWidth: 0,
      fill: colors.amber,
      zIndex: 9,
    })
  }

  if (kind === 'google') {
    return (
      <>
        {blackout ? (
          <NativePolygon
            coordinates={dim}
            fillColor="rgba(17,19,22,0.44)"
            strokeWidth={0}
            zIndex={-1000}
          />
        ) : null}
        {shapes.map((shape) => (
          <MapCircle
            key={shape.key}
            circle={shape.circle}
            viewport={viewport}
            stroke={shape.stroke}
            fill={shape.fill}
            strokeWidth={shape.strokeWidth}
            dashPattern={shape.dashPattern}
            zIndex={shape.zIndex}
          />
        ))}
        <ReplayHeads heads={heads} viewport={viewport} />
      </>
    )
  }

  return (
    <>
      <Svg
        pointerEvents="none"
        width={viewport.width}
        height={viewport.height}
        style={[StyleSheet.absoluteFill, { overflow: 'visible' }]}
      >
        {blackout ? (
          <Rect x={0} y={0} width={viewport.width} height={viewport.height} fill="rgba(17,19,22,0.44)" />
        ) : null}
        {shapes.map((shape) => (
          <SvgCircle
            key={shape.key}
            {...circlePx(shape.circle, viewport)}
            stroke={shape.stroke}
            strokeWidth={shape.strokeWidth}
            strokeDasharray={shape.dashPattern?.join(' ')}
            fill={shape.fill}
          />
        ))}
      </Svg>

      <ReplayHeads heads={heads} viewport={viewport} />
    </>
  )
}
