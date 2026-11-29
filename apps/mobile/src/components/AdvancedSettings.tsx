import React from 'react'
import { StyleSheet, View } from 'react-native'
import {
  defaultSettings,
  PRESETS,
  SETTING_HELP,
  type GameSettings,
  type PresetKey,
} from '@den/shared'

import { Segmented } from '../ui/Segmented'
import { SliderRow, StepperRow, ToggleRow } from '../ui/Stepper'
import { AppText } from '../ui/Text'
import { colors, space } from '../ui/tokens'

export const PRESET_OPTIONS = [
  { value: 'quick_hs' as const, label: 'Quick H&S' },
  { value: 'classic_manhunt' as const, label: 'Classic' },
  { value: 'battle_royale' as const, label: 'Royale' },
]

export function presetSettings(key: PresetKey): GameSettings {
  const preset = PRESETS[key]
  const mode = preset.mode ?? 'hide_seek'
  const base: GameSettings = {
    ...presetDefaults(mode),
    ...preset,
    shrink: { ...presetDefaults(mode).shrink, ...(preset.shrink ?? {}) },
    compass: { ...presetDefaults(mode).compass, ...(preset.compass ?? {}) },
    lateJoin: { ...presetDefaults(mode).lateJoin, ...(preset.lateJoin ?? {}) },
    antiCheat: { ...presetDefaults(mode).antiCheat, ...(preset.antiCheat ?? {}) },
    ble: { ...presetDefaults(mode).ble, ...(preset.ble ?? {}) },
  }
  return base
}

export function presetDefaults(mode: GameSettings['mode']): GameSettings {
  return defaultSettings(mode)
}

type AdvancedProps = {
  settings: GameSettings
  onChange: (settings: GameSettings) => void
  disabled?: boolean
}

function Group({ title, help, children }: { title: string; help?: string; children: React.ReactNode }) {
  return (
    <View style={styles.group}>
      <AppText variant="small" style={styles.groupTitle}>
        {title.toUpperCase()}
      </AppText>
      {help ? <AppText variant="small" style={styles.groupHelp}>{help}</AppText> : null}
      <View style={styles.groupBody}>{children}</View>
    </View>
  )
}

export function ModePicker({
  settings,
  onChange,
  disabled,
}: {
  settings: GameSettings
  onChange: (settings: GameSettings) => void
  disabled?: boolean
}) {
  return (
    <View style={styles.modeBlock}>
      <Segmented
        options={[
          { value: 'hide_seek', label: 'Hide & seek', icon: 'lock' },
          { value: 'manhunt', label: 'Manhunt', icon: 'navigation' },
        ]}
        value={settings.mode}
        onChange={(mode) => {
          if (mode === settings.mode) return
          const base = presetDefaults(mode)
          onChange({
            ...settings,
            mode,
            headstartSec: base.headstartSec,
            tracking: mode === 'manhunt' ? settings.tracking : 'live_blob',
            relocations:
              mode === 'hide_seek' && settings.shrink.enabled ? 0 : settings.relocations,
          })
        }}
      />
      <AppText variant="small" style={styles.modeHelp}>
        {SETTING_HELP.mode}
      </AppText>
    </View>
  )
}

export function AdvancedSettings({ settings, onChange, disabled = false }: AdvancedProps) {
  const set = (patch: Partial<GameSettings>) => {
    if (disabled) return
    onChange({ ...settings, ...patch })
  }
  const setCompass = (patch: Partial<GameSettings['compass']>) =>
    set({ compass: { ...settings.compass, ...patch } })
  const setShrink = (patch: Partial<GameSettings['shrink']>) =>
    set({ shrink: { ...settings.shrink, ...patch } })
  const setLate = (patch: Partial<GameSettings['lateJoin']>) =>
    set({ lateJoin: { ...settings.lateJoin, ...patch } })
  const setAnti = (patch: Partial<GameSettings['antiCheat']>) =>
    set({ antiCheat: { ...settings.antiCheat, ...patch } })

  return (
    <View style={styles.root}>
      <Group title="Lobby">
        <StepperRow
          label="Max players"
          help={SETTING_HELP.maxPlayers}
          value={settings.maxPlayers}
          min={2}
          max={24}
          onChange={(maxPlayers) => set({ maxPlayers })}
          disabled={disabled}
        />
        <StepperRow
          label="Denners"
          help={SETTING_HELP.dennerCount}
          value={settings.dennerCount}
          min={1}
          max={6}
          onChange={(dennerCount) => set({ dennerCount })}
          disabled={disabled}
        />
        <View style={styles.segmentRow}>
          <View style={styles.segmentCopy}>
            <AppText variant="label">Who hunts</AppText>
            <AppText variant="small">{SETTING_HELP.dennerSelection}</AppText>
          </View>
          <Segmented
            options={[
              { value: 'host', label: 'Host' },
              { value: 'random', label: 'Random' },
              { value: 'volunteer', label: 'Volunteer' },
            ]}
            value={settings.dennerSelection}
            onChange={(dennerSelection) => set({ dennerSelection })}
            style={styles.smallSegment}
          />
        </View>
      </Group>

      <Group title="Timing">
        <StepperRow
          label="Time limit"
          help={SETTING_HELP.timeLimitSec}
          value={Math.round(settings.timeLimitSec / 60)}
          min={1}
          max={240}
          step={5}
          onChange={(minutes) => set({ timeLimitSec: minutes * 60 })}
          format={(value) => `${value} min`}
          disabled={disabled}
        />
        <StepperRow
          label="Headstart"
          help={SETTING_HELP.headstartSec}
          value={Math.round(settings.headstartSec / 60)}
          min={1}
          max={60}
          onChange={(minutes) => set({ headstartSec: minutes * 60 })}
          format={(value) => `${value} min`}
          disabled={disabled}
        />
        <SliderRow
          label="Count circle"
          help={SETTING_HELP.countCircleRadius}
          value={settings.countCircleRadius}
          min={5}
          max={60}
          onChange={(countCircleRadius) => set({ countCircleRadius })}
          format={(value) => `${Math.round(value)} m`}
          disabled={disabled}
        />
      </Group>

      {settings.mode === 'hide_seek' ? (
        <Group title="Hide & seek">
          <SliderRow
            label="Hide circle"
            help={SETTING_HELP.hideRadius}
            value={settings.hideRadius}
            min={20}
            max={50}
            onChange={(hideRadius) =>
              set({
                hideRadius,
                blobRadius: Math.max(50, settings.blobRadius, hideRadius * 2),
              })
            }
            format={(value) => `${Math.round(value)} m`}
            disabled={disabled}
          />
          <SliderRow
            label="Blob radius"
            help={SETTING_HELP.blobRadius}
            value={settings.blobRadius}
            min={Math.max(50, settings.hideRadius * 2)}
            max={200}
            onChange={(blobRadius) => set({ blobRadius })}
            format={(value) => `${Math.round(value)} m`}
            disabled={disabled}
          />
          <StepperRow
            label="Relocations"
            help={
              settings.shrink.enabled
                ? 'Forced to 0 while the zone shrinks.'
                : SETTING_HELP.relocations
            }
            value={settings.relocations}
            min={0}
            max={10}
            onChange={(relocations) => set({ relocations })}
            disabled={disabled || settings.shrink.enabled}
          />
          <SliderRow
            label="Relocation window"
            help={SETTING_HELP.relocationWindowSec}
            value={settings.relocationWindowSec}
            min={30}
            max={600}
            step={15}
            onChange={(relocationWindowSec) => set({ relocationWindowSec })}
            format={(value) => `${Math.round(value)} s`}
            disabled={disabled}
          />
        </Group>
      ) : null}

      {settings.mode === 'manhunt' ? (
        <Group title="Manhunt tracking">
          <View style={styles.segmentRow}>
            <View style={styles.segmentCopy}>
              <AppText variant="label">Tracking</AppText>
              <AppText variant="small">{SETTING_HELP.tracking}</AppText>
            </View>
            <Segmented
              options={[
                { value: 'live_blob', label: 'Blob' },
                { value: 'hot_cold', label: 'Hot/cold' },
              ]}
              value={settings.tracking}
              onChange={(tracking) => set({ tracking })}
              style={styles.smallSegment}
            />
          </View>
          <StepperRow
            label="Blob refresh"
            help={SETTING_HELP.blobUpdateSec}
            value={settings.blobUpdateSec}
            min={5}
            max={60}
            step={5}
            onChange={(blobUpdateSec) => set({ blobUpdateSec })}
            format={(value) => `${value} s`}
            disabled={disabled}
          />
        </Group>
      ) : null}

      <Group title="Compass">
        <ToggleRow
          label="Hot/cold meter"
          help={SETTING_HELP['compass.enabled']}
          value={settings.compass.enabled}
          onChange={(enabled) => setCompass({ enabled })}
          disabled={disabled}
        />
        <ToggleRow
          label="Direction arrow"
          help={SETTING_HELP['compass.arrow']}
          value={settings.compass.arrow}
          onChange={(arrow) => setCompass({ arrow })}
          disabled={disabled || !settings.compass.enabled}
        />
        <StepperRow
          label="Burning below"
          help={SETTING_HELP['compass.thresholds.burning']}
          value={settings.compass.thresholds.burning}
          min={15}
          max={Math.min(100, settings.compass.thresholds.hot - 20)}
          step={5}
          onChange={(burning) => setCompass({ thresholds: { ...settings.compass.thresholds, burning } })}
          format={(value) => `${value} m`}
          disabled={disabled || !settings.compass.enabled}
        />
        <StepperRow
          label="Hot below"
          help={SETTING_HELP['compass.thresholds.hot']}
          value={settings.compass.thresholds.hot}
          min={settings.compass.thresholds.burning + 20}
          max={Math.min(1000, settings.compass.thresholds.warm - 20)}
          step={5}
          onChange={(hot) => setCompass({ thresholds: { ...settings.compass.thresholds, hot } })}
          format={(value) => `${value} m`}
          disabled={disabled || !settings.compass.enabled}
        />
        <StepperRow
          label="Warm below"
          help={SETTING_HELP['compass.thresholds.warm']}
          value={settings.compass.thresholds.warm}
          min={settings.compass.thresholds.hot + 20}
          max={Math.min(2000, settings.compass.thresholds.cold - 20)}
          step={10}
          onChange={(warm) => setCompass({ thresholds: { ...settings.compass.thresholds, warm } })}
          format={(value) => `${value} m`}
          disabled={disabled || !settings.compass.enabled}
        />
        <StepperRow
          label="Cold below"
          help={SETTING_HELP['compass.thresholds.cold']}
          value={settings.compass.thresholds.cold}
          min={settings.compass.thresholds.warm + 20}
          max={5000}
          step={25}
          onChange={(cold) => setCompass({ thresholds: { ...settings.compass.thresholds, cold } })}
          format={(value) => `${value} m`}
          disabled={disabled || !settings.compass.enabled}
        />
        <StepperRow
          label="Compass refresh"
          help={SETTING_HELP['compass.updateSec']}
          value={settings.compass.updateSec}
          min={5}
          max={60}
          step={5}
          onChange={(updateSec) => setCompass({ updateSec })}
          format={(value) => `${value} s`}
          disabled={disabled || !settings.compass.enabled}
        />
      </Group>

      <Group title="Decoys">
        <StepperRow
          label="Decoys per hider"
          help={SETTING_HELP.decoys}
          value={settings.decoys}
          min={0}
          max={5}
          onChange={(decoys) => set({ decoys })}
          disabled={disabled}
        />
        <StepperRow
          label="Decoy lifetime"
          help={SETTING_HELP.decoyDurationSec}
          value={Math.round(settings.decoyDurationSec / 60)}
          min={1}
          max={15}
          onChange={(minutes) => set({ decoyDurationSec: minutes * 60 })}
          format={(value) => `${value} min`}
          disabled={disabled || settings.decoys === 0}
        />
        <StepperRow
          label="Closest decoy"
          help={SETTING_HELP.decoyMinM}
          value={settings.decoyMinM}
          min={20}
          max={Math.max(20, settings.decoyMaxM - 10)}
          step={10}
          onChange={(decoyMinM) => set({ decoyMinM })}
          format={(value) => `${value} m`}
          disabled={disabled || settings.decoys === 0}
        />
        <StepperRow
          label="Furthest decoy"
          help={SETTING_HELP.decoyMaxM}
          value={settings.decoyMaxM}
          min={settings.decoyMinM + 10}
          max={1000}
          step={10}
          onChange={(decoyMaxM) => set({ decoyMaxM })}
          format={(value) => `${value} m`}
          disabled={disabled || settings.decoys === 0}
        />
        <StepperRow
          label="Compass diversion"
          help={SETTING_HELP.decoyCompassSec}
          value={settings.decoyCompassSec}
          min={10}
          max={600}
          step={10}
          onChange={(decoyCompassSec) => set({ decoyCompassSec })}
          format={(value) => `${value} s`}
          disabled={disabled || settings.decoys === 0}
        />
      </Group>

      <Group title="Tagging & catches">
        <ToggleRow
          label="Zombie mode"
          help={SETTING_HELP.zombie}
          value={settings.zombie}
          onChange={(zombie) => set({ zombie })}
          disabled={disabled}
        />
        <SliderRow
          label="Tag radius"
          help={SETTING_HELP.tagRadius}
          value={settings.tagRadius}
          min={1}
          max={50}
          onChange={(tagRadius) => set({ tagRadius })}
          format={(value) => `${Math.round(value)} m`}
          disabled={disabled}
        />
        <StepperRow
          label="Auto-confirm"
          help={SETTING_HELP.tagConfirmSec}
          value={settings.tagConfirmSec}
          min={5}
          max={120}
          step={5}
          onChange={(tagConfirmSec) => set({ tagConfirmSec })}
          format={(value) => `${value} s`}
          disabled={disabled}
        />
        <StepperRow
          label="Dispute window"
          help={SETTING_HELP.tagDisputeSec}
          value={settings.tagDisputeSec}
          min={10}
          max={300}
          step={10}
          onChange={(tagDisputeSec) => set({ tagDisputeSec })}
          format={(value) => `${value} s`}
          disabled={disabled}
        />
        <StepperRow
          label="Miss cooldown"
          help={SETTING_HELP.tagMissCooldownSec}
          value={settings.tagMissCooldownSec}
          min={0}
          max={300}
          step={5}
          onChange={(tagMissCooldownSec) => set({ tagMissCooldownSec })}
          format={(value) => `${value} s`}
          disabled={disabled}
        />
      </Group>

      <Group
        title="Shrinking zone"
        help="The playable circle closes in; the next circle is shown before it moves."
      >
        <ToggleRow
          label="Shrink the zone"
          help={SETTING_HELP['shrink.enabled']}
          value={settings.shrink.enabled}
          onChange={(enabled) =>
            set({
              shrink: { ...settings.shrink, enabled },
              relocations:
                enabled && settings.mode === 'hide_seek' ? 0 : settings.relocations,
            })
          }
          disabled={disabled}
        />
        <StepperRow
          label="Phases"
          help={SETTING_HELP['shrink.phases']}
          value={settings.shrink.phases}
          min={1}
          max={12}
          onChange={(phases) => setShrink({ phases })}
          disabled={disabled || !settings.shrink.enabled}
        />
        <StepperRow
          label="Time between"
          help={SETTING_HELP['shrink.intervalSec']}
          value={Math.round(settings.shrink.intervalSec / 60)}
          min={1}
          max={60}
          onChange={(minutes) =>
            setShrink({
              intervalSec: Math.max(30, minutes * 60),
              blackoutSec: Math.min(settings.shrink.blackoutSec, Math.max(30, minutes * 60 - 30)),
            })
          }
          format={(value) => `${value} min`}
          disabled={disabled || !settings.shrink.enabled}
        />
        <StepperRow
          label="Shrink factor"
          help={SETTING_HELP['shrink.factor']}
          value={settings.shrink.factor}
          min={0.1}
          max={0.95}
          step={0.05}
          onChange={(factor) => setShrink({ factor: Number(factor.toFixed(2)) })}
          format={(value) => `${value.toFixed(2)}×`}
          disabled={disabled || !settings.shrink.enabled}
        />
        <StepperRow
          label="Final radius"
          help={SETTING_HELP['shrink.minRadius']}
          value={settings.shrink.minRadius}
          min={10}
          max={500}
          step={5}
          onChange={(minRadius) => setShrink({ minRadius })}
          format={(value) => `${value} m`}
          disabled={disabled || !settings.shrink.enabled}
        />
        <StepperRow
          label="Announce early"
          help={SETTING_HELP['shrink.announceLeadSec']}
          value={settings.shrink.announceLeadSec}
          min={0}
          max={300}
          step={15}
          onChange={(announceLeadSec) => setShrink({ announceLeadSec })}
          format={(value) => `${value} s`}
          disabled={disabled || !settings.shrink.enabled}
        />
        <View style={styles.segmentRow}>
          <View style={styles.segmentCopy}>
            <AppText variant="label">Outside zone</AppText>
            <AppText variant="small">{SETTING_HELP['shrink.outsidePenalty']}</AppText>
          </View>
          <Segmented
            options={[
              { value: 'eliminate', label: 'Eliminate' },
              { value: 'reveal', label: 'Reveal' },
            ]}
            value={settings.shrink.outsidePenalty}
            onChange={(outsidePenalty) => setShrink({ outsidePenalty })}
            style={styles.smallSegment}
            disabled={!settings.shrink.enabled}
          />
        </View>
        <StepperRow
          label="Grace outside"
          help={SETTING_HELP['shrink.outsideGraceSec']}
          value={settings.shrink.outsideGraceSec}
          min={0}
          max={300}
          step={5}
          onChange={(outsideGraceSec) => setShrink({ outsideGraceSec })}
          format={(value) => `${value} s`}
          disabled={disabled || !settings.shrink.enabled}
        />
        <StepperRow
          label="Blackout"
          help={SETTING_HELP['shrink.blackoutSec']}
          value={Math.round(settings.shrink.blackoutSec / 60)}
          min={1}
          max={Math.max(1, Math.min(30, Math.floor(settings.shrink.intervalSec / 60) - 1))}
          onChange={(minutes) => setShrink({ blackoutSec: minutes * 60 })}
          format={(value) => `${value} min`}
          disabled={disabled || !settings.shrink.enabled || settings.mode !== 'hide_seek'}
        />
        <StepperRow
          label="Freeze denners"
          help={SETTING_HELP['shrink.freezeSec']}
          value={Math.round(settings.shrink.freezeSec / 60)}
          min={0}
          max={10}
          onChange={(minutes) => setShrink({ freezeSec: minutes * 60 })}
          format={(value) => `${value} min`}
          disabled={disabled || !settings.shrink.enabled || settings.mode !== 'hide_seek'}
        />
        <StepperRow
          label="Freeze circle"
          help={SETTING_HELP['shrink.freezeRadius']}
          value={settings.shrink.freezeRadius}
          min={5}
          max={100}
          step={5}
          onChange={(freezeRadius) => setShrink({ freezeRadius })}
          format={(value) => `${value} m`}
          disabled={disabled || !settings.shrink.enabled || settings.mode !== 'hide_seek'}
        />
      </Group>

      <Group title="Late join">
        <ToggleRow
          label="Allow late joiners"
          help={SETTING_HELP['lateJoin.enabled']}
          value={settings.lateJoin.enabled}
          onChange={(enabled) => setLate({ enabled })}
          disabled={disabled}
        />
        <View style={styles.segmentRow}>
          <View style={styles.segmentCopy}>
            <AppText variant="label">Join as</AppText>
            <AppText variant="small">{SETTING_HELP['lateJoin.as']}</AppText>
          </View>
          <Segmented
            options={[
              { value: 'hider', label: 'Hider' },
              { value: 'denner', label: 'Denner' },
            ]}
            value={settings.lateJoin.as}
            onChange={(as) => setLate({ as })}
            style={styles.smallSegment}
            disabled={!settings.lateJoin.enabled}
          />
        </View>
        <StepperRow
          label="Protected for"
          help={SETTING_HELP['lateJoin.protectSec']}
          value={Math.round(settings.lateJoin.protectSec / 60)}
          min={1}
          max={15}
          onChange={(minutes) => setLate({ protectSec: minutes * 60 })}
          format={(value) => `${value} min`}
          disabled={disabled || !settings.lateJoin.enabled}
        />
      </Group>

      <Group title="Fair play" help="Visible flags keep the game honest. GPS noise is never punished.">
        <StepperRow
          label="Location-off flag"
          help={SETTING_HELP['antiCheat.locationOffFlagSec']}
          value={settings.antiCheat.locationOffFlagSec}
          min={5}
          max={300}
          step={5}
          onChange={(locationOffFlagSec) => setAnti({ locationOffFlagSec })}
          format={(value) => `${value} s`}
          disabled={disabled}
        />
        <StepperRow
          label="Location-off elimination"
          help={SETTING_HELP['antiCheat.locationOffEliminateSec']}
          value={settings.antiCheat.locationOffEliminateSec}
          min={10}
          max={900}
          step={10}
          onChange={(locationOffEliminateSec) => setAnti({ locationOffEliminateSec })}
          format={(value) => `${value} s`}
          disabled={disabled}
        />
        <ToggleRow
          label="Eliminate mock GPS"
          help={SETTING_HELP['antiCheat.mockAutoEliminate']}
          value={settings.antiCheat.mockAutoEliminate}
          onChange={(mockAutoEliminate) => setAnti({ mockAutoEliminate })}
          disabled={disabled}
        />
        <StepperRow
          label="Speed limit"
          help={SETTING_HELP['antiCheat.maxSpeedMps']}
          value={settings.antiCheat.maxSpeedMps}
          min={1}
          max={40}
          onChange={(maxSpeedMps) => setAnti({ maxSpeedMps })}
          format={(value) => `${value} m/s`}
          disabled={disabled}
        />
        <StepperRow
          label="Sustained for"
          help={SETTING_HELP['antiCheat.speedSustainSec']}
          value={settings.antiCheat.speedSustainSec}
          min={1}
          max={120}
          onChange={(speedSustainSec) => setAnti({ speedSustainSec })}
          format={(value) => `${value} s`}
          disabled={disabled}
        />
        <StepperRow
          label="Exit dwell"
          help={SETTING_HELP['antiCheat.exitDwellSec']}
          value={settings.antiCheat.exitDwellSec}
          min={1}
          max={60}
          onChange={(exitDwellSec) => setAnti({ exitDwellSec })}
          format={(value) => `${value} s`}
          disabled={disabled}
        />
        <StepperRow
          label="Max GPS error"
          help={SETTING_HELP['antiCheat.maxAccuracyM']}
          value={settings.antiCheat.maxAccuracyM}
          min={5}
          max={200}
          step={5}
          onChange={(maxAccuracyM) => setAnti({ maxAccuracyM })}
          format={(value) => `${value} m`}
          disabled={disabled}
        />
      </Group>

      <Group title="Bluetooth">
        <ToggleRow
          label="BLE tag checks"
          help={`${SETTING_HELP['ble.enabled']} Not in this build.`}
          value={settings.ble.enabled}
          onChange={() => undefined}
          disabled
        />
      </Group>
    </View>
  )
}

const styles = StyleSheet.create({
  root: {
    paddingBottom: space.md,
  },
  modeBlock: {
    paddingTop: space.xs,
  },
  modeHelp: {
    paddingTop: 6,
  },
  group: {
    paddingTop: space.lg,
  },
  groupTitle: {
    fontSize: 13,
    letterSpacing: 1.2,
    fontWeight: '600',
    color: colors.faint,
  },
  groupHelp: {
    color: colors.muted,
    paddingTop: 2,
  },
  groupBody: {
    paddingTop: space.xxs,
  },
  segmentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
    paddingVertical: space.sm,
    minHeight: 56,
  },
  segmentCopy: {
    flex: 1,
    gap: 2,
  },
  smallSegment: {
    width: 180,
  },
})
