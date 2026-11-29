import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Pressable,
  Share,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { router, useLocalSearchParams } from 'expo-router'
import BottomSheet, {
  BottomSheetFooter,
  BottomSheetScrollView,
  type BottomSheetFooterProps,
} from '@gorhom/bottom-sheet'
import * as Clipboard from 'expo-clipboard'
import * as Haptics from 'expo-haptics'
import type { Circle, GameSettings, LobbyPlayer, PresetKey } from '@den/shared'

import { DEV_TOOLING } from '../src/constants/env'
import { devApplyPosition } from '@dev-tools'
import {
  AdvancedSettings,
  ModePicker,
  PRESET_OPTIONS,
  presetSettings,
} from '../src/components/AdvancedSettings'
import { useDevStore } from '../src/dev/devStore'
import { useGamePermissions } from '../src/location/permissions'
import { useEffectiveFix } from '../src/location/store'
import { MapBase } from '../src/map/MapBase'
import { MapCircle, MapMarker, PlayAreaEditor } from '../src/map/overlays'
import { useNetStore } from '../src/net/store'
import { useSession } from '../src/state/session'
import { Avatar } from '../src/ui/Avatar'
import { Digits } from '../src/ui/Digits'
import { Icon } from '../src/ui/Icon'
import { IconButton } from '../src/ui/IconButton'
import { Pill } from '../src/ui/Pill'
import { PillTabs } from '../src/ui/Segmented'
import { SheetModal, SheetModalHandle, sheetBackgroundStyle, sheetHandleStyle } from '../src/ui/Sheet'
import { SliderRow } from '../src/ui/Stepper'
import { AppText } from '../src/ui/Text'
import { showToast } from '../src/ui/Toast'
import { colors, layout, radius, shadow, space } from '../src/ui/tokens'
import { clamp } from '../src/util/format'

const DEFAULT_RADIUS = 300

function fitZoom(lat: number, height: number, radius: number): number {
  const metresPerPixel = (156_543.03392 * Math.cos((lat * Math.PI) / 180)) / 1
  const zoom = Math.log2((metresPerPixel * Math.max(120, height * 0.2)) / Math.max(120, radius))
  return clamp(Number(zoom.toFixed(2)), 11, 17)
}

export default function LobbyScreen() {
  const params = useLocalSearchParams<{ new?: string; joining?: string }>()
  const isNew = params.new === '1'
  const joining = params.joining === '1'
  const insets = useSafeAreaInsets()
  const { height } = useWindowDimensions()
  const username = useSession((s) => s.username) ?? 'Player'

  const status = useNetStore((s) => s.status)
  const playerId = useNetStore((s) => s.playerId)
  const lobby = useNetStore((s) => s.lobby)
  const view = useNetStore((s) => s.view)
  const lastError = useNetStore((s) => s.lastError)
  const createLobby = useNetStore((s) => s.createLobby)
  const updateSettings = useNetStore((s) => s.updateSettings)
  const setPlayArea = useNetStore((s) => s.setPlayArea)
  const startGame = useNetStore((s) => s.startGame)
  const volunteer = useNetStore((s) => s.volunteer)
  const sendHost = useNetStore((s) => s.sendHost)
  const leaveLobby = useNetStore((s) => s.leaveLobby)

  const effectiveFix = useEffectiveFix()
  const devOverride = useDevStore((s) => s.gpsOverride)
  const permissions = useGamePermissions()

  const [settings, setSettings] = useState<GameSettings>(() => presetSettings('quick_hs'))
  const [preset, setPreset] = useState<PresetKey | null>('quick_hs')
  const [advanced, setAdvanced] = useState(false)
  const [area, setArea] = useState<Circle>({
    center: effectiveFix
      ? { lat: effectiveFix.lat, lng: effectiveFix.lng }
      : { lat: 28.545, lng: 77.1926 },
    radius: DEFAULT_RADIUS,
  })
  const [mapCenter, setMapCenter] = useState(area.center)
  const [zoom, setZoom] = useState(() => fitZoom(area.center.lat, height, DEFAULT_RADIUS))
  const [sheetIndex, setSheetIndex] = useState(0)
  const [kickTarget, setKickTarget] = useState<LobbyPlayer | null>(null)
  const [requesting, setRequesting] = useState(false)
  const [asked, setAsked] = useState(false)

  const sheetRef = useRef<BottomSheet>(null)
  const permissionRef = useRef<SheetModalHandle>(null)
  const kickRef = useRef<SheetModalHandle>(null)
  const created = useRef(false)
  const adopted = useRef(false)
  const movedArea = useRef(false)
  const settingsDirty = useRef(false)

  const isHost = lobby ? lobby.hostId === playerId : isNew
  const snapPoints = useMemo(
    () => [
      Math.round(height * 0.36) + insets.bottom,
      Math.round(height * 0.62) + insets.bottom,
      // Fully open stops just under the top bar (top inset + 8 + 52 + gap).
      Math.round(height - insets.top - 76) + insets.bottom,
    ],
    [height, insets.bottom, insets.top],
  )
  const collapsedSnap = snapPoints[0] ?? Math.round(height * 0.29)

  const effectiveSettings = useMemo<GameSettings>(
    () => ({ ...settings, playArea: area }),
    [area, settings],
  )

  const players: LobbyPlayer[] =
    lobby?.players ??
    [
      {
        id: playerId ?? 'local',
        name: username,
        isHost: true,
        volunteered: false,
      },
    ]

  const me = players.find((player) => player.id === playerId)
  const maxPlayers = lobby?.maxPlayers ?? settings.maxPlayers
  const code = lobby?.code ?? null

  // Keep the default area under the user until they deliberately move it.
  useEffect(() => {
    if (!effectiveFix || movedArea.current || adopted.current) return
    const center = { lat: effectiveFix.lat, lng: effectiveFix.lng }
    setArea((current) => ({ ...current, center }))
    setMapCenter(center)
  }, [effectiveFix])

  // Adopt the server's lobby snapshot once (joiner or echoed host settings).
  useEffect(() => {
    if (!lobby || adopted.current) return
    adopted.current = true
    setSettings(lobby.settings)
    if (lobby.settings.playArea) {
      setArea(lobby.settings.playArea)
      setMapCenter(lobby.settings.playArea.center)
      setZoom(fitZoom(lobby.settings.playArea.center.lat, height, lobby.settings.playArea.radius))
      movedArea.current = true
    }
  }, [height, lobby])

  // Create exactly once, as soon as the socket is open.
  useEffect(() => {
    if (!isNew || created.current || status !== 'open') return
    created.current = true
    createLobby(effectiveSettings, true)
  }, [createLobby, effectiveSettings, isNew, status])

  // Debounced settings sync for the host.
  useEffect(() => {
    if (!isHost || !lobby || status !== 'open' || !settingsDirty.current) return
    const timer = setTimeout(() => {
      settingsDirty.current = false
      updateSettings(effectiveSettings)
    }, 350)
    return () => clearTimeout(timer)
  }, [effectiveSettings, isHost, lobby, status, updateSettings])

  // Debounced play-area sync while the host drags the circle.
  useEffect(() => {
    if (!isHost || !lobby || status !== 'open') return
    const timer = setTimeout(() => {
      setPlayArea(area)
    }, 400)
    return () => clearTimeout(timer)
  }, [area, isHost, lobby, setPlayArea, status])

  useEffect(() => {
    if (lobby && view && view.phase !== 'lobby') {
      router.replace('/game')
    }
  }, [lobby, view])

  const changeSettings = useCallback((next: GameSettings) => {
    settingsDirty.current = true
    setPreset(null)
    setSettings({ ...next, playArea: null })
  }, [])

  const choosePreset = useCallback(
    (key: PresetKey) => {
      const next = presetSettings(key)
      settingsDirty.current = true
      setPreset(key)
      setSettings({ ...next, playArea: null })
      showToast(`${PRESET_OPTIONS.find((option) => option.value === key)?.label ?? 'Preset'} applied`, 'success')
    },
    [],
  )

  const changeArea = useCallback((next: Circle) => {
    movedArea.current = true
    setArea(next)
    settingsDirty.current = true
  }, [])

  const handleMapPress = (point: { lat: number; lng: number }) => {
    if (DEV_TOOLING && devOverride) {
      devApplyPosition(point)
      return
    }
    if (isHost) changeArea({ ...area, center: point })
  }

  const shareCode = async () => {
    if (!code) {
      showToast(status === 'open' ? 'Creating the lobby…' : 'Connect to create a join code', 'warn')
      return
    }
    try {
      await Share.share({
        message: `Join my DEN game. Code: ${code}`,
      })
    } catch {
      await Clipboard.setStringAsync(code)
      showToast('Code copied', 'success')
    }
  }

  const copyCode = async () => {
    if (!code) {
      showToast('Code not ready yet', 'warn')
      return
    }
    await Clipboard.setStringAsync(code)
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
    showToast('Code copied', 'success')
  }

  const leave = () => {
    leaveLobby()
    router.replace('/home')
  }

  const canStart = isHost && status === 'open' && players.length >= 2 && area.radius >= 100

  const doStart = () => {
    updateSettings(effectiveSettings)
    startGame()
  }

  const renderFooter = (props: BottomSheetFooterProps) => (
    <BottomSheetFooter {...props}>
      <View style={[styles.startBar, { paddingBottom: insets.bottom + space.sm }]}>
        <Pill
          label={
            !isHost
              ? 'Waiting for host'
              : players.length < 2
                ? 'Waiting for 1 more player'
                : 'Start game'
          }
          icon={isHost ? 'play' : 'clock'}
          size="lg"
          fullWidth
          variant={canStart ? 'primary' : 'secondary'}
          disabled={!canStart}
          onPress={() => void onStart()}
        />
      </View>
    </BottomSheetFooter>
  )

  const onStart = async () => {
    if (!isHost) return
    if (status !== 'open') {
      showToast('Still connecting — try again in a moment', 'warn')
      return
    }
    if (players.length < 2) {
      showToast('At least two players are needed', 'warn')
      return
    }
    const current = await permissions.refresh()
    if (!current.foreground) {
      setAsked(false)
      permissionRef.current?.present()
      return
    }
    if (!current.background || !current.notifications) {
      const next = await permissions.requestForGame()
      if (!next.foreground) {
        setAsked(true)
        permissionRef.current?.present()
        return
      }
      if (!next.background) {
        showToast('Background location is off — keep DEN open during the game', 'warn')
      }
    }
    doStart()
  }

  const requestAndStart = async () => {
    setRequesting(true)
    const next = await permissions.requestForGame()
    setAsked(true)
    setRequesting(false)
    if (next.foreground) {
      permissionRef.current?.dismiss()
      doStart()
    } else {
      showToast('Location is required to play. Enable it in Settings.', 'error')
    }
  }

  const askKick = (player: LobbyPlayer) => {
    setKickTarget(player)
    kickRef.current?.present()
  }

  const confirmKick = () => {
    if (!kickTarget) return
    sendHost({ kind: 'kick', target: kickTarget.id })
    kickRef.current?.dismiss()
    setKickTarget(null)
  }

  const mode = effectiveSettings.mode

  if (!isNew && !lobby) {
    return (
      <View style={styles.root}>
        <MapBase
          center={mapCenter}
          zoom={zoom}
          interactive={false}
          attributionBottom={collapsedSnap + 24}
          renderOverlay={(viewport) => (
            <MapCircle circle={area} viewport={viewport} stroke={colors.coral} />
          )}
        />
        <View style={[styles.joiningCard, shadow.floating, { top: insets.top + 90 }]}>
          <ActivityIndicator color={colors.ink} />
          <View style={styles.joiningCopy}>
            <AppText variant="label">{lastError ? 'Could not join' : 'Joining lobby'}</AppText>
            <AppText variant="small">{lastError ? lastError.message : 'Waiting for the host…'}</AppText>
          </View>
        </View>
        <View style={[styles.joinBar, { bottom: insets.bottom + 16 }]}>
          <Pill label="Back to lobbies" variant="secondary" size="lg" fullWidth onPress={leave} />
        </View>
      </View>
    )
  }

  return (
    <View style={styles.root}>
      <MapBase
        center={mapCenter}
        zoom={zoom}
        onCenterChange={setMapCenter}
        onZoomChange={setZoom}
        onPress={handleMapPress}
        attributionBottom={collapsedSnap + 78}
        renderOverlay={(viewport) => (
          <>
            {isHost ? (
              <PlayAreaEditor
                circle={area}
                viewport={viewport}
                onChange={changeArea}
                accent={colors.coral}
              />
            ) : (
              <>
                <MapCircle
                  circle={area}
                  viewport={viewport}
                  stroke={colors.coral}
                  fill="rgba(242,101,79,0.09)"
                />
                <MapMarker
                  point={area.center}
                  viewport={viewport}
                  kind="me"
                  color={colors.coral}
                  size={16}
                />
              </>
            )}
          </>
        )}
      />

      <View pointerEvents="box-none" style={[styles.topBar, { paddingTop: insets.top + 8 }]}>
        <IconButton icon="back" accessibilityLabel="Leave lobby" variant="light" onPress={leave} />
        <View style={[styles.titlePill, shadow.soft]}>
          <View style={styles.titleDot} />
          <AppText variant="label" numberOfLines={1} style={styles.titleText}>
            Lobby
          </AppText>
          <View style={styles.playersPill}>
            <Icon name="users" size={14} color={colors.muted} />
            <AppText variant="monoSmall" style={styles.playersText}>
              {players.length}/{maxPlayers}
            </AppText>
          </View>
        </View>
        <IconButton
          icon="share"
          accessibilityLabel="Share lobby code"
          variant="light"
          onPress={() => void shareCode()}
        />
      </View>

      <View pointerEvents="none" style={[styles.areaLabel, { top: insets.top + 76 }]}>
        <View style={styles.areaPill}>
          <View style={styles.areaDot} />
          <AppText variant="small" numberOfLines={1} style={styles.areaText}>
            Play area ·{' '}
          </AppText>
          <Digits variant="monoSmall" style={styles.areaText}>
            {Math.round(area.radius)} m
          </Digits>
        </View>
        {isHost ? (
          <AppText variant="small" style={styles.areaHint}>
            Tap the map to move · hold the edge to resize
          </AppText>
        ) : null}
      </View>

      <View
        pointerEvents={sheetIndex === 0 ? 'box-none' : 'none'}
        style={[
          styles.mapControls,
          { bottom: collapsedSnap + 12, opacity: sheetIndex === 0 ? 1 : 0 },
        ]}
      >
        <IconButton
          icon="locate"
          accessibilityLabel="Fit play area"
          onPress={() => setZoom(fitZoom(area.center.lat, height, area.radius))}
        />
      </View>

      <BottomSheet
        ref={sheetRef}
        index={0}
        snapPoints={snapPoints}
        backgroundStyle={sheetBackgroundStyle}
        handleIndicatorStyle={sheetHandleStyle}
        onChange={setSheetIndex}
        onAnimate={(_from, to) => setSheetIndex(to)}
        enablePanDownToClose={false}
        enableDynamicSizing={false}
        animateOnMount
        footerComponent={renderFooter}
      >
        <BottomSheetScrollView
          contentContainerStyle={[
            styles.sheetContent,
            { paddingBottom: START_FOOTER_HEIGHT + insets.bottom + space.lg },
          ]}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.sheetHeader}>
            <View style={styles.sheetTitleCopy}>
              <AppText variant="heading">Game setup</AppText>
              <AppText variant="small">
                {isHost ? 'Only you can edit these' : 'The host controls the rules'}
              </AppText>
            </View>
            {sheetIndex > 0 ? (
              <IconButton
                icon="chevronDown"
                accessibilityLabel="Collapse setup"
                variant="ghost"
                size="sm"
                onPress={() => sheetRef.current?.snapToIndex(0)}
              />
            ) : null}
          </View>

          <PillTabs
            options={PRESET_OPTIONS}
            value={preset}
            onChange={(key) => choosePreset(key)}
          />

          <View style={styles.modeWrap}>
            <ModePicker
              settings={effectiveSettings}
              onChange={changeSettings}
              disabled={!isHost}
            />
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Copy invite code"
            onPress={() => void copyCode()}
            style={[styles.inviteCard, shadow.soft]}
          >
            <View style={styles.inviteCopy}>
              <AppText variant="small">Invite code</AppText>
              <AppText variant="monoLarge" style={styles.codeText}>
                {code ?? (status === 'open' ? '······' : 'OFFLINE')}
              </AppText>
              <AppText variant="small">
                {code ? 'Tap to copy · share it with friends' : 'Appears when the lobby is created'}
              </AppText>
            </View>
            <View style={styles.inviteIcon}>
              <Icon name="copy" size={20} color={colors.ink} />
            </View>
          </Pressable>

          <SliderRow
            label="Play area radius"
            help="Drag the circle handles on the map, or fine-tune here. 100 m to 2 km."
            value={area.radius}
            min={100}
            max={2000}
            step={25}
            onChange={(nextRadius) => changeArea({ ...area, radius: nextRadius })}
            format={(value) => `${Math.round(value)} m`}
            disabled={!isHost}
            last
          />

          <View style={styles.sectionRow}>
            <AppText variant="heading">Players</AppText>
            <AppText variant="monoSmall" style={styles.sectionCount}>
              {players.length}/{maxPlayers}
            </AppText>
          </View>

          {players.map((player) => {
            const self = player.id === playerId
            const volunteered = player.volunteered === true
            return (
              <View key={player.id} style={styles.playerRow}>
                <Avatar name={player.name} size={42} isHost={player.isHost} />
                <View style={styles.playerCopy}>
                  <AppText variant="label" numberOfLines={1}>
                    {player.name}
                    {self ? ' (you)' : ''}
                  </AppText>
                  <AppText variant="small">
                    {player.isHost ? 'Host' : volunteered ? 'Wants to be a denner' : 'Ready to play'}
                  </AppText>
                </View>
                {self ? (
                  <Pill
                    label="Volunteer"
                    size="sm"
                    variant={volunteered ? 'primary' : 'secondary'}
                    onPress={() => {
                      volunteer(!volunteered)
                      void Haptics.selectionAsync()
                    }}
                    disabled={!lobby}
                    haptic={false}
                  />
                ) : null}
                {isHost && !self ? (
                  <IconButton
                    icon="dots"
                    accessibilityLabel={`Options for ${player.name}`}
                    variant="ghost"
                    size="sm"
                    onPress={() => askKick(player)}
                  />
                ) : null}
              </View>
            )
          })}

          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: advanced }}
            onPress={() => {
              setAdvanced((value) => !value)
              if (!advanced) sheetRef.current?.snapToIndex(1)
            }}
            style={styles.advancedToggle}
          >
            <View style={styles.advancedIcon}>
              <Icon name="sliders" size={20} color={colors.ink} />
            </View>
            <View style={styles.advancedCopy}>
              <AppText variant="label">Advanced</AppText>
              <AppText variant="small">
                {advanced ? 'Every rule, with a one-line explanation' : 'Timing, compass, shrinking zone, fair play'}
              </AppText>
            </View>
            <Icon name={advanced ? 'chevronUp' : 'chevronDown'} size={19} color={colors.faint} />
          </Pressable>

          {advanced ? (
            <AdvancedSettings
              settings={effectiveSettings}
              onChange={changeSettings}
              disabled={!isHost}
            />
          ) : null}

          <View style={styles.footnote}>
            <Icon name="shield" size={15} color={colors.muted} />
            <AppText variant="small" style={styles.footnoteText}>
              Location is only shared during the game. The indicator stays visible and everything stops when
              the game ends.
            </AppText>
          </View>
        </BottomSheetScrollView>
      </BottomSheet>

      <SheetModal ref={permissionRef} snapPoints={['76%']}>
        <View style={styles.permissionIcon}>
          <Icon name="shield" size={28} color={colors.coral} />
        </View>
        <AppText variant="title" style={styles.permissionTitle}>
          Before you start
        </AppText>
        <AppText variant="body" style={styles.permissionBody}>
          DEN needs your location while a game is running — including when your screen is off, so the hunt
          stays fair. We ask for “while using the app” first, then “allow all the time”.
        </AppText>
        <View style={styles.permissionList}>
          <PermissionLine title="Only during a game" body="Tracking starts when the countdown begins and stops the moment it ends." />
          <PermissionLine title="Always visible" body="A sharing indicator sits on top of the map for the whole game." />
          <PermissionLine title="Never sold" body="Location goes only to players in your game. No ads, no accounts." />
        </View>
        <Pill
          label={
            permissions.foreground === 'granted'
              ? 'Start game'
              : asked
                ? 'Open settings'
                : 'Allow location'
          }
          size="lg"
          fullWidth
          loading={requesting}
          onPress={() => {
            if (permissions.foreground === 'granted') {
              permissionRef.current?.dismiss()
              doStart()
            } else if (asked) {
              void permissions.openSettings()
            } else {
              void requestAndStart()
            }
          }}
        />
        {permissions.background === 'denied' ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => void permissions.openSettings()}
            style={styles.permissionLink}
          >
            <AppText variant="small" style={styles.permissionLinkText}>
              Background location is off. Open settings to allow it.
            </AppText>
          </Pressable>
        ) : null}
        <AppText variant="small" style={styles.permissionFootnote}>
          You can leave the game at any time. Sharing stops immediately.
        </AppText>
      </SheetModal>

      <SheetModal ref={kickRef} snapPoints={['40%']} scrollable={false}>
        <AppText variant="heading">Remove {kickTarget?.name ?? 'player'}?</AppText>
        <AppText variant="body" style={styles.kickBody}>
          They will leave this lobby. They can rejoin with the code while there is space.
        </AppText>
        <View style={styles.kickActions}>
          <Pill
            label="Cancel"
            variant="secondary"
            onPress={() => kickRef.current?.dismiss()}
            style={styles.kickButton}
          />
          <Pill label="Remove" variant="danger" onPress={confirmKick} style={styles.kickButton} />
        </View>
      </SheetModal>
    </View>
  )
}

function PermissionLine({ title, body }: { title: string; body: string }) {
  return (
    <View style={styles.permissionLine}>
      <View style={styles.permissionTick}>
        <Icon name="check" size={14} color={colors.cyan} />
      </View>
      <View style={styles.permissionLineCopy}>
        <AppText variant="label">{title}</AppText>
        <AppText variant="small">{body}</AppText>
      </View>
    </View>
  )
}

/** Start pill (lg) plus top padding, pinned to the bottom of the setup sheet. */
const START_FOOTER_HEIGHT = 72

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.canvas },
  topBar: {
    position: 'absolute',
    left: layout.screenPadding,
    right: layout.screenPadding,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    zIndex: 30,
    elevation: 30,
  },
  titlePill: {
    flex: 1,
    height: 48,
    borderRadius: radius.full,
    backgroundColor: colors.surface,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    gap: 8,
  },
  titleDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: colors.coral,
  },
  titleText: { flex: 1 },
  playersPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.surfaceAlt,
    paddingHorizontal: 8,
    height: 28,
    borderRadius: radius.full,
  },
  playersText: { color: colors.muted },
  areaLabel: {
    position: 'absolute',
    left: layout.screenPadding,
    gap: 5,
  },
  areaPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    alignSelf: 'flex-start',
    backgroundColor: colors.surface,
    borderRadius: radius.full,
    paddingHorizontal: 11,
    height: 32,
    ...shadow.soft,
  },
  areaText: { color: colors.ink, fontWeight: '600' },
  areaDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: colors.coral,
  },
  areaHint: {
    color: colors.muted,
    marginLeft: 6,
  },
  mapControls: {
    position: 'absolute',
    right: layout.screenPadding,
    gap: 8,
    zIndex: 20,
    elevation: 20,
  },
  startBar: {
    paddingHorizontal: layout.screenPadding,
    paddingTop: space.sm,
    backgroundColor: colors.surface,
  },
  sheetContent: {
    paddingHorizontal: layout.screenPadding,
    gap: space.xs,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: space.xs,
    paddingBottom: space.sm,
  },
  sheetTitleCopy: { gap: 1 },
  modeWrap: { paddingTop: space.xs, paddingBottom: space.sm },
  inviteCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    marginTop: space.sm,
    marginBottom: space.sm,
  },
  inviteCopy: { gap: 1 },
  codeText: { fontSize: 27, letterSpacing: 4 },
  inviteIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadow.soft,
  },
  sectionRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    paddingTop: space.lg,
    paddingBottom: space.xs,
  },
  sectionCount: { color: colors.muted },
  playerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingVertical: space.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.line,
  },
  playerCopy: { flex: 1, gap: 1 },
  advancedToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingVertical: space.lg,
    marginTop: space.xs,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.line,
  },
  advancedIcon: {
    width: 40,
    height: 40,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  advancedCopy: { flex: 1, gap: 1 },
  footnote: {
    flexDirection: 'row',
    gap: space.xs,
    paddingTop: space.lg,
    alignItems: 'flex-start',
  },
  footnoteText: { flex: 1 },
  joiningCard: {
    position: 'absolute',
    left: layout.screenPadding,
    right: layout.screenPadding,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    padding: space.md,
  },
  joiningCopy: { flex: 1, gap: 1 },
  joinBar: {
    position: 'absolute',
    left: layout.screenPadding,
    right: layout.screenPadding,
  },
  permissionIcon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.coralSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: space.md,
  },
  permissionTitle: { marginBottom: space.xs },
  permissionBody: { color: colors.muted },
  permissionList: {
    gap: space.md,
    paddingVertical: space.xl,
  },
  permissionLine: {
    flexDirection: 'row',
    gap: space.sm,
    alignItems: 'flex-start',
  },
  permissionTick: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: colors.cyanSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  permissionLineCopy: { flex: 1, gap: 1 },
  permissionLink: { paddingTop: space.md, alignItems: 'center' },
  permissionLinkText: { color: colors.coralDark, fontWeight: '600' },
  permissionFootnote: {
    textAlign: 'center',
    color: colors.faint,
    paddingTop: space.md,
  },
  kickBody: { color: colors.muted, paddingTop: space.sm },
  kickActions: {
    flexDirection: 'row',
    gap: space.sm,
    paddingTop: space.xl,
  },
  kickButton: { flex: 1 },
})
