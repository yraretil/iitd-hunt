import React, { useEffect, useRef } from 'react'
import { StyleSheet, View } from 'react-native'
import Svg, { Circle, Path, Text as SvgText } from 'react-native-svg'
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated'
import * as Haptics from 'expo-haptics'
import type { Band, Sector } from '@den/shared'

import { AppText } from '../ui/Text'
import { colors, shadow, space } from '../ui/tokens'

export const BAND_COLORS: Record<Band, string> = {
  freezing: '#4F7ED6',
  cold: '#5AA7D9',
  warm: '#D9A431',
  hot: '#E4813A',
  burning: '#D9493A',
}

const BAND_LABELS: Record<Band, string> = {
  freezing: 'Freezing',
  cold: 'Cold',
  warm: 'Warm',
  hot: 'Hot',
  burning: 'Burning',
}

const BAND_ORDER: Band[] = ['freezing', 'cold', 'warm', 'hot', 'burning']

function polar(cx: number, cy: number, radius: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180
  return { x: cx + radius * Math.cos(rad), y: cy + radius * Math.sin(rad) }
}

function arcPath(cx: number, cy: number, radius: number, start: number, end: number) {
  const a = polar(cx, cy, radius, start)
  const b = polar(cx, cy, radius, end)
  const large = end - start > 180 ? 1 : 0
  return `M ${a.x} ${a.y} A ${radius} ${radius} 0 ${large} 1 ${b.x} ${b.y}`
}

const HAPTIC_STEP: Record<Band, number> = {
  freezing: 0,
  cold: 1,
  warm: 2,
  hot: 3,
  burning: 4,
}

async function fireBandHaptic(band: Band) {
  try {
    switch (HAPTIC_STEP[band]) {
      case 0:
        return
      case 1:
        await Haptics.selectionAsync()
        return
      case 2:
        await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
        return
      case 3:
        await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
        return
      case 4:
        await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy)
        return
    }
  } catch {
    // Haptics are a nicety; a device without a vibrator must not error.
  }
}

/**
 * Quantised hot/cold dial. North-up, so it needs no magnetometer: the arrow is
 * the coarse 8-sector bearing and the N marker makes the orientation explicit.
 * Haptics get heavier, and repeat faster, as the band gets hotter.
 */
export const CompassWidget = React.memo(function CompassWidget({
  band,
  sector,
  role,
  compact = false,
  showArrow = true,
}: {
  band: Band
  sector?: Sector
  role: 'denner' | 'hider'
  compact?: boolean
  showArrow?: boolean
}) {
  const size = compact ? 88 : 116
  const angle = useSharedValue(0)
  const lastHaptic = useRef(0)

  useEffect(() => {
    const target = (sector ?? 0) * 45
    let delta = ((target - (angle.value % 360) + 540) % 360) - 180
    angle.value = withTiming(angle.value + delta, { duration: 520 })
  }, [angle, sector])

  useEffect(() => {
    const now = Date.now()
    if (now - lastHaptic.current < 2500) return
    lastHaptic.current = now
    void fireBandHaptic(band)
    if (band !== 'hot' && band !== 'burning') return
    const every = band === 'burning' ? 2600 : 4200
    const timer = setInterval(() => {
      lastHaptic.current = Date.now()
      void fireBandHaptic(band)
    }, every)
    return () => clearInterval(timer)
  }, [band])

  const needleStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${angle.value}deg` }],
  }))

  const center = size / 2
  const stroke = Math.max(6, size * 0.07)
  const radius = center - stroke / 2 - 3
  const gap = 4
  const sweep = 360 / BAND_ORDER.length

  return (
    <View style={styles.wrap}>
      <View style={[styles.dial, { width: size, height: size, borderRadius: center }, shadow.soft]}>
        <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
          {BAND_ORDER.map((key, index) => {
            const start = index * sweep + gap / 2
            const end = (index + 1) * sweep - gap / 2
            const active = key === band
            return (
              <React.Fragment key={key}>
                <Path
                  d={arcPath(center, center, radius, start, end)}
                  stroke={BAND_COLORS[key]}
                  strokeWidth={active ? stroke + 1.5 : stroke}
                  strokeLinecap="round"
                  fill="none"
                  opacity={active ? 1 : 0.32}
                />
              </React.Fragment>
            )
          })}
          <SvgText
            x={center}
            y={13}
            textAnchor="middle"
            fontSize={9}
            fontWeight="700"
            fill={colors.faint}
          >
            N
          </SvgText>
          <Circle cx={center} cy={center} r={2.2} fill={colors.ink} />
        </Svg>
        <Animated.View style={[styles.needle, { width: size, height: size }, needleStyle]}>
          <Svg width={size} height={size}>
            {showArrow ? (
              <Path
                d={`M ${center} ${center - 30} L ${center + 6.5} ${center + 13} L ${center} ${center + 7} L ${center - 6.5} ${center + 13} Z`}
                fill={colors.ink}
              />
            ) : null}
          </Svg>
        </Animated.View>
        <View style={[styles.centerLabel, { top: center + 24, width: size - 18 }]}>
          <AppText
            variant="small"
            align="center"
            numberOfLines={1}
            style={[styles.bandLabel, { color: BAND_COLORS[band] }]}
          >
            {BAND_LABELS[band]}
          </AppText>
        </View>
      </View>
      <AppText variant="small" style={styles.caption}>
        {role === 'denner' ? 'Nearest hider' : 'Being tracked'}
      </AppText>
    </View>
  )
})

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    gap: 5,
  },
  dial: {
    backgroundColor: 'rgba(255,255,255,0.94)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  needle: {
    position: 'absolute',
    left: 0,
    top: 0,
  },
  centerLabel: {
    position: 'absolute',
    left: 9,
    alignItems: 'center',
  },
  bandLabel: {
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: -0.1,
    lineHeight: 16,
  },
  caption: {
    color: colors.muted,
    fontWeight: '600',
    backgroundColor: 'rgba(255,255,255,0.94)',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    overflow: 'hidden',
  },
})
