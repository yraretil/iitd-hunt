import React, { memo } from 'react'
import { StyleSheet } from 'react-native'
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

import { colors } from '../ui/tokens'
import { MapViewport, metresPerPixel, project } from '../map/projection'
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
  if (viewport.width <= 0 || viewport.height <= 0) return null
  const playArea = index.doc.settings.playArea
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
          stroke="rgba(21,23,26,0.14)"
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

/**
 * Everything that changes with playback time: zone, blackout, locks, blobs,
 * decoys, tag pulses, flags and player heads. Kept to one SVG plus a small set
 * of absolutely-positioned head views so a scrub does not rebuild the tiles or
 * the full paths.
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

        {zone ? (
          <SvgCircle
            {...circlePx(zone, viewport)}
            stroke="rgba(21,23,26,0.55)"
            strokeWidth={2.5}
            fill="rgba(21,23,26,0.02)"
          />
        ) : null}
        {next ? (
          <SvgCircle
            {...circlePx(next.circle, viewport)}
            stroke={colors.cyan}
            strokeWidth={2}
            strokeDasharray="9 8"
            fill="rgba(14,152,170,0.03)"
          />
        ) : null}

        {showCountCircles
          ? index.countCircles.map((entry) => (
              <SvgCircle
                key={`count-${entry.dennerId}`}
                {...circlePx(entry.circle, viewport)}
                stroke={colors.coral}
                strokeWidth={1.4}
                strokeDasharray="4 6"
                fill="rgba(242,101,79,0.06)"
              />
            ))
          : null}

        {freezeActive && blackout
          ? blackout.freezeCircles.map((entry) => (
              <SvgCircle
                key={`freeze-${entry.dennerId}`}
                {...circlePx(entry.circle, viewport)}
                stroke={colors.cyan}
                strokeWidth={2}
                strokeDasharray="7 6"
                fill="rgba(14,152,170,0.09)"
              />
            ))
          : null}

        {blobs.map((blob) => (
          <SvgCircle
            key={`blob-${blob.id}`}
            {...circlePx(blob.circle, viewport)}
            stroke="rgba(242,101,79,0.5)"
            strokeWidth={1.3}
            strokeDasharray="5 7"
            fill="rgba(242,101,79,0.04)"
          />
        ))}

        {decoys.map((decoy) => (
          <SvgCircle
            key={`decoy-${decoy.id}`}
            {...circlePx({ center: decoy.center, radius: decoy.radius }, viewport)}
            stroke="rgba(242,101,79,0.6)"
            strokeWidth={1.5}
            strokeDasharray="4 8"
            fill="rgba(242,101,79,0.05)"
          />
        ))}

        {index.players.map((player) => {
          const role = roleAtEvent(player, t)
          if (role !== 'hider') return null
          const lock = lockAt(player, t)
          if (!lock) return null
          return (
            <React.Fragment key={`lock-${player.info.id}`}>
              {lock.blob && !blackout ? (
                <SvgCircle
                  {...circlePx(lock.blob, viewport)}
                  stroke="rgba(242,101,79,0.5)"
                  strokeWidth={1.3}
                  strokeDasharray="5 7"
                  fill="rgba(242,101,79,0.04)"
                />
              ) : null}
              {lock.circle ? (
                <SvgCircle
                  {...circlePx(lock.circle, viewport)}
                  stroke={colors.cyan}
                  strokeWidth={1.8}
                  fill="rgba(14,152,170,0.11)"
                />
              ) : null}
            </React.Fragment>
          )
        })}

        {/* Active tag pulse around the hider being tagged. */}
        {index.tags
          .filter((tag) => t >= tag.at && t < tag.at + 2_600)
          .map((tag) => {
            const player = index.byId.get(tag.hiderId)
            // Pin the pulse to where the tag happened, not the moving hider.
            const pos = player ? positionAt(player, tag.at) : null
            if (!pos) return null
            const progress = Math.min(1, (t - tag.at) / 2_600)
            const center = project(pos, viewport)
            const radiusM = 6 + 26 * progress
            return (
              <SvgCircle
                key={`tag-${tag.tagId}`}
                cx={center.x}
                cy={center.y}
                r={radiusM / metresPerPixel(pos.lat, viewport.zoom)}
                stroke={colors.coral}
                strokeWidth={2.4 * (1 - progress) + 0.6}
                opacity={1 - progress * 0.75}
                fill="none"
              />
            )
          })}

        {/* Active anti-cheat flags sit on the player's last known point. */}
        {index.players.map((player) => {
          const flags = flagsAt(player, t)
          if (flags.length === 0) return null
          const pos = positionAt(player, t)
          if (!pos) return null
          const center = project(pos, viewport)
          return (
            <React.Fragment key={`flag-${player.info.id}`}>
              <SvgCircle
                cx={center.x}
                cy={center.y}
                r={12}
                stroke={colors.amber}
                strokeWidth={2}
                fill="rgba(180,122,36,0.12)"
              />
              <SvgCircle cx={center.x} cy={center.y} r={2.4} fill={colors.amber} />
            </React.Fragment>
          )
        })}
      </Svg>

      <ReplayHeads heads={heads} viewport={viewport} />
    </>
  )
}
