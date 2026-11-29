import { Platform, TextStyle, ViewStyle } from 'react-native'

import { startupTheme } from './theme'

/**
 * DEN design tokens. Light, airy, soft-grey surfaces; near-black ink; one role
 * accent per side. Nothing saturated except the accent and the map markers.
 *
 * The palette is frozen at module load from the saved preference (see
 * `theme.ts`); switching themes reloads the JS bundle so every static
 * StyleSheet picks up the new values. Keys are identical in both palettes.
 */
export type ColorTokens = {
  ink: string
  inkSoft: string
  muted: string
  faint: string
  line: string
  lineStrong: string
  surface: string
  surfaceAlt: string
  canvas: string
  mapBase: string
  mapWash: string
  coral: string
  coralDark: string
  coralSoft: string
  cyan: string
  cyanBright: string
  cyanSoft: string
  green: string
  greenSoft: string
  amber: string
  amberSoft: string
  danger: string
  dangerSoft: string
  white: string
  black: string
  scrim: string
  /** Foreground for ink-filled surfaces (selected segment, primary pill, toast). */
  onInk: string
  /** Translucent floating-control fill. */
  glass: string
}

const lightColors: ColorTokens = {
  ink: '#15171A',
  inkSoft: '#2E3238',
  muted: '#6F757E',
  faint: '#9AA0A7',
  line: '#E8E7E3',
  lineStrong: '#D9D8D3',
  surface: '#FFFFFF',
  surfaceAlt: '#F3F2EE',
  canvas: '#F7F6F2',
  mapBase: '#ECEBE4',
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
  onInk: '#FFFFFF',
  glass: 'rgba(255,255,255,0.72)',
}

const darkColors: ColorTokens = {
  ink: '#F2F1EC',
  inkSoft: '#D6D7D2',
  muted: '#9CA1A7',
  faint: '#727880',
  line: '#2C2F33',
  lineStrong: '#3C4045',
  surface: '#1E2023',
  surfaceAlt: '#26292C',
  canvas: '#141618',
  mapBase: '#15181A',
  mapWash: 'rgba(9,11,13,0.62)',
  coral: '#FF7A63',
  coralDark: '#FF8E7A',
  coralSoft: '#3A2421',
  cyan: '#3FC3D4',
  cyanBright: '#5AD6E6',
  cyanSoft: '#12313A',
  green: '#7FB287',
  greenSoft: '#1E2A20',
  amber: '#E0A44E',
  amberSoft: '#33291A',
  danger: '#F06A5C',
  dangerSoft: '#3A1F1C',
  white: '#FFFFFF',
  black: '#000000',
  scrim: 'rgba(0,0,0,0.55)',
  onInk: '#15171A',
  glass: 'rgba(30,32,35,0.78)',
}

export const colors: ColorTokens =
  startupTheme === 'dark' ? darkColors : lightColors

/** Fold an alpha into a hex colour (map shapes and SVG have no alpha prop). */
export function withAlpha(color: string, opacity: number): string {
  if (opacity >= 1) return color
  const hex = color.startsWith('#') ? color.slice(1) : ''
  if (hex.length !== 6) return color
  const r = Number.parseInt(hex.slice(0, 2), 16)
  const g = Number.parseInt(hex.slice(2, 4), 16)
  const b = Number.parseInt(hex.slice(4, 6), 16)
  return `rgba(${r},${g},${b},${opacity})`
}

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
