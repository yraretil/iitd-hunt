import React from 'react'
import Svg, { Circle, G, Line, Path, Rect } from 'react-native-svg'

import { colors } from './tokens'

export type IconName =
  | 'search'
  | 'filter'
  | 'plus'
  | 'minus'
  | 'close'
  | 'back'
  | 'chevronRight'
  | 'chevronDown'
  | 'chevronUp'
  | 'users'
  | 'user'
  | 'pin'
  | 'locate'
  | 'navigation'
  | 'sliders'
  | 'bell'
  | 'lock'
  | 'unlock'
  | 'play'
  | 'share'
  | 'crown'
  | 'clock'
  | 'compass'
  | 'eye'
  | 'code'
  | 'check'
  | 'copy'
  | 'wifiOff'
  | 'radio'
  | 'pencil'
  | 'target'
  | 'map'
  | 'refresh'
  | 'flag'
  | 'alert'
  | 'shield'
  | 'dots'
  | 'kick'
  | 'swap'
  | 'grid'
  | 'key'
  | 'arrowUpRight'
  | 'layers'
  | 'route'

type IconProps = {
  name: IconName
  size?: number
  color?: string
  strokeWidth?: number
}

/** Small hand-drawn icon set. No icon fonts, no third-party packs. */
export function Icon({ name, size = 22, color = colors.ink, strokeWidth = 1.8 }: IconProps) {
  const common = {
    stroke: color,
    strokeWidth,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    fill: 'none' as const,
  }
  const dot = (cx: number, cy: number, r = 1.6) => <Circle cx={cx} cy={cy} r={r} fill={color} />

  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      {name === 'search' && (
        <G {...common}>
          <Circle cx={10.8} cy={10.8} r={6.8} />
          <Line x1={15.9} y1={15.9} x2={21} y2={21} />
        </G>
      )}
      {name === 'filter' && (
        <G {...common}>
          <Line x1={4} y1={7} x2={20} y2={7} />
          <Line x1={7} y1={12} x2={17} y2={12} />
          <Line x1={10} y1={17} x2={14} y2={17} />
        </G>
      )}
      {name === 'plus' && (
        <G {...common}>
          <Line x1={12} y1={5} x2={12} y2={19} />
          <Line x1={5} y1={12} x2={19} y2={12} />
        </G>
      )}
      {name === 'minus' && (
        <G {...common}>
          <Line x1={5} y1={12} x2={19} y2={12} />
        </G>
      )}
      {name === 'close' && (
        <G {...common}>
          <Line x1={6} y1={6} x2={18} y2={18} />
          <Line x1={18} y1={6} x2={6} y2={18} />
        </G>
      )}
      {name === 'back' && (
        <G {...common}>
          <Path d="M15 4.5 7.5 12 15 19.5" />
        </G>
      )}
      {name === 'chevronRight' && (
        <G {...common}>
          <Path d="m9 5 7 7-7 7" />
        </G>
      )}
      {name === 'chevronDown' && (
        <G {...common}>
          <Path d="m5 9 7 7 7-7" />
        </G>
      )}
      {name === 'chevronUp' && (
        <G {...common}>
          <Path d="m5 15 7-7 7 7" />
        </G>
      )}
      {name === 'users' && (
        <G {...common}>
          <Circle cx={9} cy={8.5} r={3.2} />
          <Path d="M3.4 19.5c.6-3.4 2.8-5.2 5.6-5.2s5 1.8 5.6 5.2" />
          <Path d="M15.5 5.8a3 3 0 0 1 0 5.6" />
          <Path d="M17.2 14.7c2 .5 3.2 2.2 3.5 4.8" />
        </G>
      )}
      {name === 'user' && (
        <G {...common}>
          <Circle cx={12} cy={8} r={3.6} />
          <Path d="M5 20c.7-3.9 3.3-6 7-6s6.3 2.1 7 6" />
        </G>
      )}
      {name === 'pin' && (
        <G {...common}>
          <Path d="M12 21s6.8-6.1 6.8-11a6.8 6.8 0 1 0-13.6 0C5.2 14.9 12 21 12 21Z" />
          <Circle cx={12} cy={10} r={2.4} />
        </G>
      )}
      {name === 'locate' && (
        <G {...common}>
          <Circle cx={12} cy={12} r={6} />
          <Circle cx={12} cy={12} r={1.8} fill={color} stroke="none" />
          <Line x1={12} y1={2.5} x2={12} y2={5} />
          <Line x1={12} y1={19} x2={12} y2={21.5} />
          <Line x1={2.5} y1={12} x2={5} y2={12} />
          <Line x1={19} y1={12} x2={21.5} y2={12} />
        </G>
      )}
      {name === 'navigation' && (
        <G {...common}>
          <Path d="M20.5 3.5 3.7 10.2l7.3 2.8 2.8 7.3 6.7-16.8Z" />
          <Path d="m11 13 4.2-4.2" />
        </G>
      )}
      {name === 'sliders' && (
        <G {...common}>
          <Line x1={3.5} y1={6.5} x2={20.5} y2={6.5} />
          <Circle cx={9} cy={6.5} r={2} fill={colors.surface} />
          <Line x1={3.5} y1={12} x2={20.5} y2={12} />
          <Circle cx={15.5} cy={12} r={2} fill={colors.surface} />
          <Line x1={3.5} y1={17.5} x2={20.5} y2={17.5} />
          <Circle cx={7} cy={17.5} r={2} fill={colors.surface} />
        </G>
      )}
      {name === 'bell' && (
        <G {...common}>
          <Path d="M18 9.2a6 6 0 0 0-12 0c0 4.3-1.6 5.7-2.2 6.3h16.4c-.6-.6-2.2-2-2.2-6.3Z" />
          <Path d="M9.6 19a2.6 2.6 0 0 0 4.8 0" />
        </G>
      )}
      {name === 'lock' && (
        <G {...common}>
          <Rect x={4.8} y={10.2} width={14.4} height={10} rx={3.2} />
          <Path d="M8.4 10V7.8a3.6 3.6 0 0 1 7.2 0V10" />
          <Circle cx={12} cy={15.2} r={1.1} fill={color} stroke="none" />
        </G>
      )}
      {name === 'unlock' && (
        <G {...common}>
          <Rect x={4.8} y={10.2} width={14.4} height={10} rx={3.2} />
          <Path d="M8.4 10V7.8a3.6 3.6 0 0 1 7-1.2" />
        </G>
      )}
      {name === 'play' && (
        <G {...common}>
          <Path d="M8.5 5.5 19 12 8.5 18.5v-13Z" fill={color} stroke="none" />
        </G>
      )}
      {name === 'share' && (
        <G {...common}>
          <Circle cx={6} cy={12} r={2.4} />
          <Circle cx={17.5} cy={6} r={2.4} />
          <Circle cx={17.5} cy={18} r={2.4} />
          <Line x1={8.1} y1={10.9} x2={15.4} y2={7.1} />
          <Line x1={8.1} y1={13.1} x2={15.4} y2={16.9} />
        </G>
      )}
      {name === 'crown' && (
        <G {...common}>
          <Path d="m3.5 8 4.6 4L12 5l3.9 7 4.6-4-1.8 10H5.3L3.5 8Z" />
        </G>
      )}
      {name === 'clock' && (
        <G {...common}>
          <Circle cx={12} cy={12} r={8.2} />
          <Path d="M12 7.6V12l3.2 2" />
        </G>
      )}
      {name === 'compass' && (
        <G {...common}>
          <Circle cx={12} cy={12} r={8.6} />
          <Path d="m15.6 8.4-2 5.2-5.2 2 2-5.2 5.2-2Z" fill={color} stroke="none" />
        </G>
      )}
      {name === 'eye' && (
        <G {...common}>
          <Path d="M2.8 12S6.2 5.8 12 5.8 21.2 12 21.2 12 17.8 18.2 12 18.2 2.8 12 2.8 12Z" />
          <Circle cx={12} cy={12} r={2.8} />
        </G>
      )}
      {name === 'code' && (
        <G {...common}>
          <Path d="M9 6.5 3.5 12 9 17.5" />
          <Path d="m15 6.5 5.5 5.5L15 17.5" />
        </G>
      )}
      {name === 'check' && (
        <G {...common}>
          <Path d="m4.5 12.5 5 5L19.5 6.5" />
        </G>
      )}
      {name === 'copy' && (
        <G {...common}>
          <Rect x={8.5} y={8.5} width={11.5} height={11.5} rx={2.6} />
          <Path d="M15.5 8.5V6.4a2 2 0 0 0-2-2H6.4a2 2 0 0 0-2 2v7.1a2 2 0 0 0 2 2h2.1" />
        </G>
      )}
      {name === 'wifiOff' && (
        <G {...common}>
          <Path d="M3 3l18 18" />
          <Path d="M8.6 15.5a5 5 0 0 1 6.8 0" />
          <Path d="M5.4 12.2a10 10 0 0 1 3-1.8" />
          <Path d="M15.6 10.4a10 10 0 0 1 3 1.8" />
          <Path d="M2.5 8.8A15 15 0 0 1 7 6.2" />
          <Path d="M17 6.2a15 15 0 0 1 4.5 2.6" />
          {dot(12, 19)}
        </G>
      )}
      {name === 'radio' && (
        <G {...common}>
          <Circle cx={12} cy={12} r={2} fill={color} />
          <Path d="M8.1 8.1a5.5 5.5 0 0 0 0 7.8" />
          <Path d="M15.9 15.9a5.5 5.5 0 0 0 0-7.8" />
          <Path d="M5.2 5.2a9.6 9.6 0 0 0 0 13.6" />
          <Path d="M18.8 18.8a9.6 9.6 0 0 0 0-13.6" />
        </G>
      )}
      {name === 'pencil' && (
        <G {...common}>
          <Path d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3Z" />
          <Path d="m13.8 5.8 3 3" />
        </G>
      )}
      {name === 'target' && (
        <G {...common}>
          <Circle cx={12} cy={12} r={7.2} />
          <Circle cx={12} cy={12} r={2.4} />
          <Line x1={12} y1={2.6} x2={12} y2={5.4} />
          <Line x1={12} y1={18.6} x2={12} y2={21.4} />
          <Line x1={2.6} y1={12} x2={5.4} y2={12} />
          <Line x1={18.6} y1={12} x2={21.4} y2={12} />
        </G>
      )}
      {name === 'map' && (
        <G {...common}>
          <Path d="M9 4.5 3.5 6.8v12.7L9 17.2l6 2.3 5.5-2.3V4.5L15 6.8 9 4.5Z" />
          <Line x1={9} y1={4.5} x2={9} y2={17.2} />
          <Line x1={15} y1={6.8} x2={15} y2={19.5} />
        </G>
      )}
      {name === 'refresh' && (
        <G {...common}>
          <Path d="M20 12a8 8 0 1 1-2.4-5.7" />
          <Path d="M20 3.5V8h-4.5" />
        </G>
      )}
      {name === 'flag' && (
        <G {...common}>
          <Line x1={5.5} y1={21} x2={5.5} y2={3.5} />
          <Path d="M5.5 4.5h11l-2.2 4 2.2 4h-11" />
        </G>
      )}
      {name === 'alert' && (
        <G {...common}>
          <Path d="M12 3.5 21.5 20h-19L12 3.5Z" />
          <Line x1={12} y1={9.5} x2={12} y2={14} />
          {dot(12, 17)}
        </G>
      )}
      {name === 'shield' && (
        <G {...common}>
          <Path d="M12 2.8 20 6v6c0 4.6-3.4 7.8-8 9.2-4.6-1.4-8-4.6-8-9.2V6l8-3.2Z" />
          <Path d="m8.6 11.8 2.3 2.3 4.5-4.5" />
        </G>
      )}
      {name === 'dots' && (
        <G fill={color} stroke="none">
          {dot(5.5, 12, 1.8)}
          {dot(12, 12, 1.8)}
          {dot(18.5, 12, 1.8)}
        </G>
      )}
      {name === 'kick' && (
        <G {...common}>
          <Circle cx={9} cy={8} r={3.4} />
          <Path d="M2.8 20c.7-3.8 3.1-5.8 6.2-5.8 1.2 0 2.3.3 3.2.9" />
          <Line x1={16} y1={16} x2={21} y2={21} />
          <Line x1={21} y1={16} x2={16} y2={21} />
        </G>
      )}
      {name === 'swap' && (
        <G {...common}>
          <Path d="M4 8h14l-3.5-3.5" />
          <Path d="M20 16H6l3.5 3.5" />
        </G>
      )}
      {name === 'grid' && (
        <G {...common}>
          <Rect x={4} y={4} width={6.5} height={6.5} rx={1.8} />
          <Rect x={13.5} y={4} width={6.5} height={6.5} rx={1.8} />
          <Rect x={4} y={13.5} width={6.5} height={6.5} rx={1.8} />
          <Rect x={13.5} y={13.5} width={6.5} height={6.5} rx={1.8} />
        </G>
      )}
      {name === 'key' && (
        <G {...common}>
          <Circle cx={8} cy={16} r={3.5} />
          <Path d="m10.6 13.4 6.9-6.9" />
          <Path d="m15.5 8.5 2 2" />
          <Path d="m17.5 6.5 2 2" />
        </G>
      )}
      {name === 'arrowUpRight' && (
        <G {...common}>
          <Path d="M7 17 17 7" />
          <Path d="M9 7h8v8" />
        </G>
      )}
      {name === 'layers' && (
        <G {...common}>
          <Path d="m12 3 9 5-9 5-9-5 9-5Z" />
          <Path d="m3.5 12.3 8.5 4.7 8.5-4.7" />
          <Path d="m3.5 16.6 8.5 4.7 8.5-4.7" />
        </G>
      )}
      {name === 'route' && (
        <G {...common}>
          <Circle cx={5.5} cy={18} r={2.5} />
          <Circle cx={18.5} cy={6} r={2.5} />
          <Path d="M8 18h5.5a3.5 3.5 0 0 0 0-7h-3a3.5 3.5 0 0 1 0-7H16" />
        </G>
      )}
    </Svg>
  )
}
