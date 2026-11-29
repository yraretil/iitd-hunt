import React, { useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import type { LatLng } from '@den/shared'

import { AppText } from '../ui/Text'
import { colors, radius, shadow } from '../ui/tokens'
import { MapViewport, project } from '../map/projection'

export type ReplayHeadModel = {
  id: string
  name: string
  role: 'hider' | 'denner' | 'spectator'
  position: LatLng
  eliminated: boolean
  me: boolean
}

const HEAD_COLOR = {
  hider: colors.cyan,
  denner: colors.coral,
  spectator: colors.faint,
} as const

const LABEL_WIDTH = 124
const LABEL_HEIGHT = 22

/**
 * Moving head dots for the replay map. Labels are hidden when their clamped
 * pills would overlap another head; tapping a dot reveals just that name.
 */
export function ReplayHeads({
  heads,
  viewport,
}: {
  heads: ReplayHeadModel[]
  viewport: MapViewport
}) {
  const [selected, setSelected] = useState<string | null>(null)

  const crowded = new Set<string>()
  const boxes = heads.map((head) => {
    const point = project(head.position, viewport)
    return {
      id: head.id,
      left: Math.max(4, Math.min(viewport.width - LABEL_WIDTH - 4, point.x - LABEL_WIDTH / 2)),
      top: point.y - 34,
    }
  })
  for (let i = 0; i < boxes.length; i += 1) {
    const a = boxes[i]
    if (!a) continue
    for (let j = i + 1; j < boxes.length; j += 1) {
      const b = boxes[j]
      if (!b) continue
      if (
        Math.abs(a.left - b.left) < LABEL_WIDTH + 2 &&
        Math.abs(a.top - b.top) < LABEL_HEIGHT + 2
      ) {
        crowded.add(a.id)
        crowded.add(b.id)
      }
    }
  }

  return (
    <>
      {heads.map((head) => (
        <ReplayHead
          key={head.id}
          head={head}
          viewport={viewport}
          labelVisible={!crowded.has(head.id) || selected === head.id}
          onSelect={() => setSelected((current) => (current === head.id ? null : head.id))}
        />
      ))}
    </>
  )
}

function ReplayHead({
  head,
  viewport,
  labelVisible,
  onSelect,
}: {
  head: ReplayHeadModel
  viewport: MapViewport
  labelVisible: boolean
  onSelect: () => void
}) {
  const point = project(head.position, viewport)
  const color = head.eliminated ? colors.faint : HEAD_COLOR[head.role]
  const size = head.me ? 18 : 14
  const left = Math.max(
    4,
    Math.min(viewport.width - LABEL_WIDTH - 4, point.x - LABEL_WIDTH / 2),
  )
  const labelTop = point.y - 34
  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.head,
        { transform: [{ translateX: point.x - size / 2 }, { translateY: point.y - size / 2 }] },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={labelVisible ? head.name : `Show ${head.name}`}
        onPress={onSelect}
        hitSlop={12}
        style={[
          styles.dot,
          {
            width: size,
            height: size,
            borderRadius: size / 2,
            backgroundColor: head.eliminated ? colors.white : color,
            borderColor: head.me ? colors.ink : colors.white,
            borderWidth: head.me ? 2.5 : 2,
            opacity: head.eliminated ? 0.6 : 1,
          },
          shadow.soft,
        ]}
      />
      {labelVisible ? (
        <View
          pointerEvents="none"
          style={[
            styles.label,
            {
              left: left - (point.x - size / 2),
              top: labelTop - (point.y - size / 2),
              width: LABEL_WIDTH,
            },
          ]}
        >
          <View style={[styles.labelPill, head.me && styles.labelPillMe]}>
            <AppText
              variant="small"
              numberOfLines={1}
              style={[styles.labelText, { color: head.eliminated ? colors.muted : color }]}
            >
              {head.me ? `${head.name} · you` : head.name}
            </AppText>
          </View>
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  head: {
    position: 'absolute',
    left: 0,
    top: 0,
  },
  dot: {
    position: 'absolute',
    left: 0,
    top: 0,
  },
  label: {
    position: 'absolute',
    alignItems: 'center',
  },
  labelPill: {
    maxWidth: LABEL_WIDTH,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.full,
    backgroundColor: 'rgba(255,255,255,0.92)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(21,23,26,0.10)',
  },
  labelPillMe: {
    backgroundColor: colors.white,
    borderColor: 'rgba(21,23,26,0.28)',
  },
  labelText: {
    fontSize: 12,
    lineHeight: 15,
    fontWeight: '600',
  },
})
