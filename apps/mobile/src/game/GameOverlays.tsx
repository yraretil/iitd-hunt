import React, { useEffect, useRef, useState } from 'react'
import { StyleSheet } from 'react-native'
import Animated, { FadeOut } from 'react-native-reanimated'
import type { Circle, LatLng } from '@den/shared'
import { destination } from '@den/shared'

import { useMapKind } from '../map/context'
import { AccuracyCircle, BlobCircle, MapCircle, MapLabel, MapMarker } from '../map/overlays'
import type { MapViewport } from '../map/projection'
import type { PlayerView } from '../net/types'
import { colors, withAlpha } from '../ui/tokens'
import { formatClock } from '../util/format'
import { useGameClock } from './useGameClock'

type Props = {
  view: PlayerView
  mePoint: LatLng | null
  accuracy: number | null
  accent: string
  viewport: MapViewport
}

function topOf(circle: Circle): LatLng {
  return destination(circle.center, 0, circle.radius)
}

function CountdownLabel({
  point,
  until,
  prefix,
  tone,
  viewport,
  offsetY = -34,
}: {
  point: LatLng
  until: number
  prefix: string
  tone: string
  viewport: MapViewport
  offsetY?: number
}) {
  const now = useGameClock()
  return (
    <MapLabel
      point={point}
      viewport={viewport}
      text={`${prefix} ${formatClock(until - now)}`}
      tone={tone}
      offsetY={offsetY}
    />
  )
}

/** The zone's previous edge, briefly faded out when the zone shrinks. */
function useZoneGhost(zone: Circle | null) {
  const previous = useRef<Circle | null>(zone)
  const [ghost, setGhost] = useState<Circle | null>(null)

  useEffect(() => {
    const old = previous.current
    const shrunk =
      old &&
      zone &&
      (old.radius > zone.radius + 0.5 ||
        old.center.lat !== zone.center.lat ||
        old.center.lng !== zone.center.lng)
    previous.current = zone
    if (!shrunk) return
    setGhost(old)
    const timer = setTimeout(() => setGhost(null), 1100)
    return () => clearTimeout(timer)
  }, [zone])

  return ghost
}

/**
 * Every in-game map layer. Memoised as one component so opening the player
 * sheet or a local UI state change never re-renders the map shapes. Countdown
 * labels tick internally, so a clock tick does not rebuild the circles.
 */
export const GameOverlays = React.memo(function GameOverlays({
  view,
  mePoint,
  accuracy,
  accent,
  viewport,
}: Props) {
  const ghost = useZoneGhost(view.zone)
  const mapKind = useMapKind()
  const me = view.me
  const countCircle = view.countCircles[0]
  const freezeCircle = view.freezeCircles[0]

  return (
    <>
      {ghost ? (
        mapKind === 'google' ? (
          <MapCircle
            circle={ghost}
            viewport={viewport}
            stroke={withAlpha(colors.ink, 0.22)}
            fill={withAlpha(colors.ink, 0.015)}
            strokeWidth={1.5}
            zIndex={-1}
          />
        ) : (
          <Animated.View
            key={`ghost-${ghost.radius}-${ghost.center.lat}-${ghost.center.lng}`}
            pointerEvents="none"
            style={StyleSheet.absoluteFill}
            exiting={FadeOut.duration(900)}
          >
            <MapCircle
              circle={ghost}
              viewport={viewport}
              stroke={withAlpha(colors.ink, 0.22)}
              fill={withAlpha(colors.ink, 0.015)}
              strokeWidth={1.5}
            />
          </Animated.View>
        )
      ) : null}
      {view.zone ? (
        <MapCircle
          circle={view.zone}
          viewport={viewport}
          stroke={withAlpha(colors.ink, 0.46)}
          fill={withAlpha(colors.ink, 0.02)}
          strokeWidth={2}
          zIndex={0}
        />
      ) : null}
      {view.nextZone ? (
        <MapCircle
          circle={view.nextZone.circle}
          viewport={viewport}
          stroke={colors.cyan}
          fill="rgba(14,152,170,0.035)"
          dashed
          strokeWidth={1.8}
          zIndex={1}
        />
      ) : null}
      {view.zone && view.nextZone ? (
        <CountdownLabel
          point={destination(view.zone.center, 0, view.zone.radius)}
          until={view.nextZone.at}
          prefix="Shrinks in"
          tone={colors.ink}
          viewport={viewport}
        />
      ) : null}
      {view.countCircles.map((entry) => (
        <MapCircle
          key={`count-${entry.dennerId}`}
          circle={entry.circle}
          viewport={viewport}
          stroke={colors.coral}
          fill="rgba(242,101,79,0.075)"
          dashed
          strokeWidth={1.6}
          zIndex={2}
        />
      ))}
      {countCircle ? (
        <MapLabel
          point={topOf(countCircle.circle)}
          viewport={viewport}
          text="Counting"
          tone={colors.coralDark}
          offsetY={-32}
        />
      ) : null}
      {view.freezeCircles.map((entry) => (
        <MapCircle
          key={`freeze-${entry.dennerId}`}
          circle={entry.circle}
          viewport={viewport}
          stroke={colors.coral}
          fill="rgba(242,101,79,0.09)"
          dashed
          strokeWidth={2}
          zIndex={3}
        />
      ))}
      {freezeCircle ? (
        <CountdownLabel
          point={topOf(freezeCircle.circle)}
          until={freezeCircle.until}
          prefix="Frozen"
          tone={colors.coralDark}
          viewport={viewport}
          offsetY={-34}
        />
      ) : null}
      {me.lock ? (
        <MapCircle
          circle={{ center: me.lock.center, radius: me.lock.radius }}
          viewport={viewport}
          stroke={accent}
          fill={me.role === 'denner' ? 'rgba(242,101,79,0.10)' : 'rgba(14,152,170,0.11)'}
          strokeWidth={2.2}
          zIndex={4}
        />
      ) : null}
      {view.blobs?.map((blob) => (
        <BlobCircle key={`blob-${blob.id}`} circle={blob.circle} viewport={viewport} zIndex={5} />
      ))}
      {view.denners
        ?.filter((entry) => entry.id !== me.id)
        .map((entry) => (
          <MapMarker
            key={`denner-${entry.id}`}
            point={entry.pos}
            viewport={viewport}
            color={colors.coral}
            size={16}
          />
        ))}
      {accuracy !== null && mePoint ? (
        <AccuracyCircle point={mePoint} accuracy={Math.max(12, accuracy)} viewport={viewport} />
      ) : null}
      {mePoint ? (
        <MapMarker point={mePoint} viewport={viewport} kind="me" color={accent} size={19} />
      ) : null}
    </>
  )
})
