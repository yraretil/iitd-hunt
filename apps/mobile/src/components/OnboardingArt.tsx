import React from 'react'
import { StyleSheet, View } from 'react-native'
import Svg, { Circle, Ellipse, Path, Rect } from 'react-native-svg'

import { AppText } from '../ui/Text'
import { Icon } from '../ui/Icon'
import { colors, radius, shadow } from '../ui/tokens'

function MapArt() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 320 250">
      <Rect x={4} y={4} width={312} height={242} rx={34} fill={colors.surfaceAlt} />
      <Path d="M-10 90 C 55 78, 90 110, 155 96 S 260 58, 332 78" stroke={colors.surface} strokeWidth={16} fill="none" strokeLinecap="round" />
      <Path d="M42 -10 C 56 50, 40 94, 70 160 S 100 235, 90 262" stroke={colors.surface} strokeWidth={12} fill="none" strokeLinecap="round" />
      <Path d="M210 -10 C 200 52, 236 90, 220 150 S 200 220, 214 262" stroke={colors.surface} strokeWidth={11} fill="none" strokeLinecap="round" />
      <Ellipse cx={88} cy={188} rx={56} ry={38} fill={colors.greenSoft} />
      <Ellipse cx={244} cy={176} rx={40} ry={30} fill={colors.greenSoft} />
      <Circle cx={160} cy={126} r={68} fill="rgba(14,152,170,0.08)" stroke={colors.cyan} strokeWidth={2} strokeDasharray="7 7" />
      <Circle cx={160} cy={126} r={10} fill={colors.coral} stroke={colors.surface} strokeWidth={4} />
      <Circle cx={204} cy={90} r={5} fill={colors.ink} opacity={0.25} />
      <Circle cx={112} cy={166} r={7} fill={colors.ink} opacity={0.18} />
    </Svg>
  )
}

function LocationArt() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 320 250">
      <Circle cx={160} cy={128} r={104} fill="rgba(242,101,79,0.055)" />
      <Circle cx={160} cy={128} r={78} fill="rgba(242,101,79,0.08)" />
      <Circle cx={160} cy={128} r={52} fill="rgba(242,101,79,0.12)" />
      <Path
        d="M160 86c-18 0-32 14-32 32 0 24 32 48 32 48s32-24 32-48c0-18-14-32-32-32Z"
        fill={colors.coral}
      />
      <Circle cx={160} cy={117} r={10} fill={colors.white} />
      <Circle cx={62} cy={70} r={7} fill={colors.cyan} />
      <Circle cx={258} cy={184} r={5} fill={colors.ink} opacity={0.25} />
      <Circle cx={248} cy={78} r={4} fill={colors.coral} opacity={0.55} />
      <Path d="M40 196h38" stroke={colors.ink} strokeWidth={2} strokeLinecap="round" opacity={0.15} />
      <Path d="M246 218h34" stroke={colors.ink} strokeWidth={2} strokeLinecap="round" opacity={0.15} />
    </Svg>
  )
}

function AlertArt() {
  return (
    <View style={styles.alertWrap}>
      <View style={[styles.notifCard, styles.notifTop, shadow.soft]}>
        <View style={[styles.notifTile, { backgroundColor: colors.coralSoft }]}>
          <Icon name="bell" size={20} color={colors.coralDark} />
        </View>
        <View style={styles.notifCopy}>
          <AppText variant="label">Denner nearby</AppText>
          <AppText variant="small">Inside your blob</AppText>
        </View>
        <View style={styles.notifTime}>
          <AppText variant="monoSmall">now</AppText>
        </View>
      </View>
      <View style={[styles.notifCard, styles.notifMid, shadow.soft]}>
        <View style={[styles.notifTile, { backgroundColor: colors.cyanSoft }]}>
          <Icon name="compass" size={20} color={colors.cyan} />
        </View>
        <View style={styles.notifCopy}>
          <AppText variant="label">Zone shrinking</AppText>
          <AppText variant="small">Next circle is live</AppText>
        </View>
        <View style={styles.notifTime}>
          <AppText variant="monoSmall">1:30</AppText>
        </View>
      </View>
      <View style={[styles.bellCircle, shadow.floating]}>
        <Icon name="bell" size={54} color={colors.ink} />
        <View style={styles.bellDot} />
      </View>
      <View style={[styles.hapticArc, styles.hapticArcOne]} />
      <View style={[styles.hapticArc, styles.hapticArcTwo]} />
    </View>
  )
}

export function OnboardingArt({ page }: { page: number }) {
  return (
    <View style={styles.wrap}>
      <View style={styles.canvas}>
        {page === 0 ? <MapArt /> : page === 1 ? <LocationArt /> : <AlertArt />}
      </View>
      {page === 0 ? (
        <View style={[styles.floatPill, styles.pillLeft]}>
          <View style={styles.pillDotCyan} />
          <AppText variant="monoSmall">hide circle · 30 m</AppText>
        </View>
      ) : null}
      {page === 1 ? (
        <View style={[styles.floatPill, styles.pillLeft]}>
          <View style={styles.pillDotCoral} />
          <AppText variant="small" style={styles.pillStrong}>
            Live only while playing
          </AppText>
        </View>
      ) : null}

    </View>
  )
}

const styles = StyleSheet.create({
  wrap: {
    height: 280,
    justifyContent: 'center',
  },
  canvas: {
    height: 250,
    width: '100%',
    maxWidth: 340,
    alignSelf: 'center',
  },
  floatPill: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    height: 36,
    paddingHorizontal: 13,
    borderRadius: radius.full,
    backgroundColor: colors.surface,
    ...shadow.soft,
  },
  pillLeft: { left: 6, bottom: 8 },
  pillRight: { right: 4, bottom: 16 },
  pillDotCyan: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.cyan,
  },
  pillDotCoral: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.coral,
  },
  pillStrong: {
    fontWeight: '600',
    color: colors.ink,
  },
  alertWrap: {
    height: 250,
    width: '100%',
    maxWidth: 340,
    alignSelf: 'center',
  },
  notifCard: {
    position: 'absolute',
    width: 258,
    height: 64,
    borderRadius: 20,
    backgroundColor: colors.surface,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    zIndex: 2,
  },
  notifTop: {
    top: 18,
    left: 8,
    transform: [{ rotate: '-3deg' }],
  },
  notifMid: {
    top: 88,
    right: 8,
    transform: [{ rotate: '2deg' }],
  },
  notifTile: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  notifCopy: { flex: 1, gap: 1 },
  notifTime: {
    paddingHorizontal: 7,
    height: 24,
    borderRadius: 12,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hapticArc: {
    position: 'absolute',
    left: '50%',
    borderWidth: 1.5,
    borderColor: colors.coral,
    borderRadius: 120,
  },
  hapticArcOne: {
    width: 170,
    height: 170,
    marginLeft: -85,
    top: 120,
    opacity: 0.28,
  },
  hapticArcTwo: {
    width: 214,
    height: 214,
    marginLeft: -107,
    top: 98,
    opacity: 0.13,
  },
  bellCircle: {
    position: 'absolute',
    left: '50%',
    marginLeft: -60,
    top: 150,
    width: 120,
    height: 120,
    borderRadius: 60,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 3,
  },
  bellDot: {
    position: 'absolute',
    top: 24,
    right: 28,
    width: 13,
    height: 13,
    borderRadius: 7,
    backgroundColor: colors.coral,
    borderWidth: 2,
    borderColor: colors.surface,
  },
})
