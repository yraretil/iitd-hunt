import { Platform, TextStyle, ViewStyle } from 'react-native'

/**
 * DEN design tokens. Light, airy, soft-grey surfaces; near-black ink; one role
 * accent per side. Nothing saturated except the accent and the map markers.
 */
export const colors = {
  ink: '#15171A',
  inkSoft: '#2E3238',
  muted: '#6F757E',
  faint: '#9AA0A7',
  line: '#E8E7E3',
  lineStrong: '#D9D8D3',
  surface: '#FFFFFF',
  surfaceAlt: '#F3F2EE',
  canvas: '#F7F6F2',
  mapWash: 'rgba(250,249,245,0.42)',
  coral: '#F2654F',
  coralDark: '#D94E38',
  coralSoft: '#FDEBE7',
  cyan: '#0E98AA',
  cyanBright: '#22B8C9',
  cyanSoft: '#E4F5F7',
  green: '#4F7F55',
  greenSoft: '#EAF1E8',
  amber: '#B47A24',
  amberSoft: '#F8EEDC',
  danger: '#C64234',
  dangerSoft: '#FBE9E7',
  white: '#FFFFFF',
  black: '#000000',
  scrim: 'rgba(20,22,20,0.28)',
} as const

export const radius = {
  sm: 14,
  md: 20,
  lg: 28,
  xl: 34,
  full: 999,
} as const

export const space = {
  xxs: 4,
  xs: 8,
  sm: 12,
  md: 16,
  lg: 20,
  xl: 24,
  xxl: 32,
  xxxl: 40,
  huge: 56,
} as const

export const layout = {
  screenPadding: 20,
  pillHeightSm: 38,
  pillHeightMd: 48,
  pillHeightLg: 56,
  iconButton: 48,
  minTouch: 48,
} as const

export const shadow = {
  floating: {
    shadowColor: '#23261F',
    shadowOpacity: 0.14,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    elevation: 8,
  } as ViewStyle,
  soft: {
    shadowColor: '#23261F',
    shadowOpacity: 0.08,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  } as ViewStyle,
  sheet: {
    shadowColor: '#1B1E19',
    shadowOpacity: 0.16,
    shadowRadius: 28,
    shadowOffset: { width: 0, height: -6 },
    elevation: 20,
  } as ViewStyle,
} as const

const sans = Platform.select({ android: 'sans-serif', ios: 'System', default: 'System' })
const sansMedium = Platform.select({ android: 'sans-serif-medium', ios: 'System', default: 'System' })

export const fonts = {
  sans,
  sansMedium,
  mono: 'JetBrainsMono-Medium',
} as const

export type TextVariant =
  | 'display'
  | 'title'
  | 'heading'
  | 'body'
  | 'bodyStrong'
  | 'label'
  | 'small'
  | 'mono'
  | 'monoLarge'
  | 'monoSmall'

export const type: Record<TextVariant, TextStyle> = {
  display: {
    fontFamily: sansMedium,
    fontSize: 36,
    lineHeight: 40,
    fontWeight: '700',
    letterSpacing: -1.2,
    color: colors.ink,
  },
  title: {
    fontFamily: sansMedium,
    fontSize: 27,
    lineHeight: 32,
    fontWeight: '700',
    letterSpacing: -0.7,
    color: colors.ink,
  },
  heading: {
    fontFamily: sansMedium,
    fontSize: 20,
    lineHeight: 25,
    fontWeight: '700',
    letterSpacing: -0.3,
    color: colors.ink,
  },
  body: {
    fontFamily: sans,
    fontSize: 16,
    lineHeight: 23,
    fontWeight: '400',
    color: colors.inkSoft,
  },
  bodyStrong: {
    fontFamily: sansMedium,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '600',
    color: colors.ink,
  },
  label: {
    fontFamily: sansMedium,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '600',
    color: colors.ink,
  },
  small: {
    fontFamily: sans,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '400',
    color: colors.muted,
  },
  mono: {
    fontFamily: fonts.mono,
    fontSize: 16,
    lineHeight: 21,
    fontWeight: '500',
    letterSpacing: 0.2,
    color: colors.ink,
  },
  monoLarge: {
    fontFamily: fonts.mono,
    fontSize: 30,
    lineHeight: 36,
    fontWeight: '500',
    letterSpacing: 1,
    color: colors.ink,
  },
  monoSmall: {
    fontFamily: fonts.mono,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '500',
    letterSpacing: 0.2,
    color: colors.ink,
  },
}

export const roleColors = {
  denner: colors.coral,
  dennerSoft: colors.coralSoft,
  hider: colors.cyan,
  hiderSoft: colors.cyanSoft,
  spectator: colors.faint,
  spectatorSoft: colors.surfaceAlt,
} as const
