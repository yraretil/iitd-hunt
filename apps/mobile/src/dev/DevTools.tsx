import type { LatLng } from '@den/shared'
import * as Haptics from 'expo-haptics'
import { Pressable, StyleSheet, View } from 'react-native'

import { SERVER_URL } from '../constants/env'
import { useLocationStore } from '../location/store'
import { StepperRow, ToggleRow } from '../ui/Stepper'
import { AppText } from '../ui/Text'
import { showToast } from '../ui/Toast'
import { colors, radius, shadow, space } from '../ui/tokens'
import { useDevStore } from './devStore'

/** Sets the fake fix and tells the caller's game socket about it. */
export function devApplyPosition(
  point: LatLng,
  send?: (fix: { lat: number; lng: number; accuracy: number; ts: number }) => void,
): void {
  const fix = { ...point, accuracy: 4, ts: Date.now() }
  useLocationStore.getState().setDevFix(fix)
  send?.(fix)
  void Haptics.selectionAsync()
  showToast('Dev position set', 'success')
}

export function DevGpsBanner({ top, inline = false }: { top?: number; inline?: boolean }) {
  const gpsOverride = useDevStore((s) => s.gpsOverride)
  if (!gpsOverride) return null
  return (
    <View pointerEvents="none" style={[styles.banner, inline ? styles.inline : { top: top ?? 0 }]}>
      <View style={styles.dot} />
      <AppText variant="small" style={styles.bannerText}>
        Dev GPS · tap map
      </AppText>
    </View>
  )
}

export function DevProfileSection({
  zoom,
  onZoomChange,
}: {
  zoom: number
  onZoomChange: (zoom: number) => void
}) {
  const gpsOverride = useDevStore((s) => s.gpsOverride)
  const setGpsOverride = useDevStore((s) => s.setGpsOverride)
  const setDevFix = useLocationStore((s) => s.setDevFix)
  const devFix = useLocationStore((s) => s.devFix)

  return (
    <View style={styles.section}>
      <AppText variant="small" style={styles.heading}>
        DEVELOPER
      </AppText>
      <ToggleRow
        label="Tap map to set my position"
        help="Dev builds only. Stripped from release bundles."
        value={gpsOverride}
        onChange={(value) => {
          setGpsOverride(value)
          showToast(value ? 'Tap the map to place yourself' : 'Dev map tap off')
        }}
      />
      {devFix ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            setDevFix(null)
            showToast('Dev position cleared — using real GPS')
          }}
          style={styles.clearRow}
        >
          <AppText variant="small" style={styles.clearText}>
            Clear dev position
          </AppText>
        </Pressable>
      ) : null}
      <StepperRow
        label="Map zoom"
        help="Fallback map zoom level"
        value={Math.round(zoom)}
        min={12}
        max={18}
        onChange={onZoomChange}
      />
      <View style={styles.serverRow}>
        <AppText variant="small">Server</AppText>
        <AppText variant="monoSmall" numberOfLines={1} style={styles.serverValue}>
          {SERVER_URL}
        </AppText>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  banner: {
    position: 'absolute',
    left: 20,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.surface,
    borderRadius: radius.full,
    paddingHorizontal: 11,
    height: 30,
    ...shadow.soft,
  },
  inline: {
    position: 'relative',
    left: 0,
    alignSelf: 'flex-start',
  },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.coral },
  bannerText: { fontWeight: '600' },
  section: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
    paddingTop: space.xs,
    paddingBottom: space.sm,
  },
  heading: {
    fontSize: 13,
    letterSpacing: 1.2,
    fontWeight: '600',
    color: colors.faint,
    paddingTop: space.sm,
  },
  clearRow: {
    alignSelf: 'flex-start',
    paddingVertical: space.xs,
  },
  clearText: { color: colors.coralDark, fontWeight: '600' },
  serverRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.sm,
  },
  serverValue: { color: colors.muted, flexShrink: 1 },
})
