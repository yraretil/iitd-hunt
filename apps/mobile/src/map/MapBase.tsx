import React, { memo, useEffect, useMemo, useRef, useState } from 'react'
import { LayoutChangeEvent, StyleProp, StyleSheet, View, ViewStyle } from 'react-native'
import MapView, { PROVIDER_GOOGLE, type Region } from 'react-native-maps'
import type { LatLng } from '@den/shared'

import { MAPS_CONFIGURED } from '../constants/env'
import { colors } from '../ui/tokens'
import { isDarkTheme } from '../ui/theme'
import { MapKindContext } from './context'
import { darkMapStyle, lightMapStyle } from './mapStyle'
import { MapViewport, zoomFromRegion } from './projection'
import { TileMap } from './TileMap'

type MapProps = {
  center: LatLng
  zoom: number
  onCenterChange?: (center: LatLng) => void
  onZoomChange?: (zoom: number) => void
  onPress?: (point: LatLng) => void
  interactive?: boolean
  style?: StyleProp<ViewStyle>
  renderOverlay?: (viewport: MapViewport) => React.ReactNode
  attributionBottom?: number
  attributionTop?: boolean
}

function samePoint(a: LatLng, b: LatLng): boolean {
  return Math.abs(a.lat - b.lat) < 1e-6 && Math.abs(a.lng - b.lng) < 1e-6
}

/**
 * Google base map. Camera moves are pushed imperatively (only when the app
 * intentionally changes `center`/`zoom`), never with a controlled `region`
 * prop: a controlled region snaps the camera back the moment a gesture ends
 * and fights a drag while it is happening. Overlays are native map children,
 * so they follow pans and pinches without any JS projection.
 */
const GoogleBase = memo(function GoogleBase({
  center,
  zoom,
  onCenterChange,
  onZoomChange,
  onPress,
  interactive = true,
  style,
  renderOverlay,
}: MapProps) {
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [ready, setReady] = useState(false)
  const mapRef = useRef<MapView | null>(null)
  const initial = useRef<{ center: LatLng; zoom: number } | null>(null)
  const shown = useRef<{ center: LatLng; zoom: number } | null>(null)
  const target = useRef<{ center: LatLng; zoom: number } | null>(null)

  const viewport = useMemo<MapViewport>(
    () => ({ center, zoom, width: size.width, height: size.height }),
    [center, size.height, size.width, zoom],
  )

  // The map mounts once the layout is known, so the camera can start at the
  // right zoom instead of the zero-size region (which used to clamp to 18).
  if (size.width > 0 && initial.current === null) {
    initial.current = { center, zoom }
    shown.current = { center, zoom }
    target.current = { center, zoom }
  }

  useEffect(() => {
    if (!ready) return
    const previous = target.current
    if (!previous) return
    // Only the props the caller actually controls can drive the camera; an
    // uncontrolled axis is left to the user's gestures until a prop changes.
    const centerChanged =
      onCenterChange !== undefined && !samePoint(previous.center, center)
    const zoomChanged = onZoomChange !== undefined && Math.abs(previous.zoom - zoom) > 0.001
    target.current = { center, zoom }
    if (!centerChanged && !zoomChanged) return
    // A gesture just reported this exact camera: the native map is already
    // there, so pushing it back would be the snap we are removing.
    const current = shown.current
    const centerSettled =
      !centerChanged || (current !== null && samePoint(current.center, center))
    const zoomSettled =
      !zoomChanged || (current !== null && Math.abs(current.zoom - zoom) < 0.02)
    if (centerSettled && zoomSettled) return
    const nextCenter = centerChanged ? center : current?.center ?? center
    const nextZoom = zoomChanged ? zoom : current?.zoom ?? zoom
    shown.current = { center: nextCenter, zoom: nextZoom }
    mapRef.current?.animateCamera(
      {
        center: { latitude: nextCenter.lat, longitude: nextCenter.lng },
        zoom: nextZoom,
        heading: 0,
        pitch: 0,
      },
      { duration: 300 },
    )
  }, [center, onCenterChange, onZoomChange, ready, zoom])

  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout
    setSize((current) =>
      current.width === width && current.height === height ? current : { width, height },
    )
  }

  const onRegionChangeComplete = (next: Region, details?: { isGesture?: boolean }) => {
    if (!interactive) return
    // Programmatic camera moves also complete here; never echo them back.
    if (details?.isGesture === false) return
    if (size.width < 50 || size.height < 50) return
    const nextCenter = { lat: next.latitude, lng: next.longitude }
    const moved =
      Math.abs(nextCenter.lat - center.lat) > 1e-7 ||
      Math.abs(nextCenter.lng - center.lng) > 1e-7
    const rawZoom = zoomFromRegion(next.latitudeDelta, size.height, next.latitude)
    const nextZoom = Number.isFinite(rawZoom)
      ? Math.max(11, Math.min(19, rawZoom))
      : zoom
    const zoomed = Math.abs(nextZoom - zoom) > 0.05
    if (!moved && !zoomed) return
    // The camera is now here: remember it so the prop echo below is a no-op.
    shown.current = { center: nextCenter, zoom: nextZoom }
    if (moved) onCenterChange?.(nextCenter)
    if (zoomed) onZoomChange?.(nextZoom)
  }

  const start = initial.current

  return (
    <View style={[styles.root, style]} onLayout={onLayout}>
      {size.width > 0 && start ? (
        <MapView
          ref={mapRef}
          provider={PROVIDER_GOOGLE}
          style={StyleSheet.absoluteFill}
          initialCamera={{
            center: { latitude: start.center.lat, longitude: start.center.lng },
            zoom: start.zoom,
            heading: 0,
            pitch: 0,
          }}
          customMapStyle={isDarkTheme ? darkMapStyle : lightMapStyle}
          scrollEnabled={interactive}
          zoomEnabled={interactive}
          rotateEnabled={false}
          pitchEnabled={false}
          toolbarEnabled={false}
          moveOnMarkerPress={false}
          showsCompass={false}
          showsMyLocationButton={false}
          showsUserLocation={false}
          onMapReady={() => setReady(true)}
          onPress={(event) => {
            const coordinate = event.nativeEvent.coordinate
            onPress?.({ lat: coordinate.latitude, lng: coordinate.longitude })
          }}
          onRegionChangeComplete={onRegionChangeComplete}
        >
          <MapKindContext.Provider value="google">
            {renderOverlay?.(viewport)}
          </MapKindContext.Provider>
        </MapView>
      ) : null}
    </View>
  )
})

/**
 * Chooses the base map. With no Google key, the raster fallback keeps the app
 * fully usable (and screenshotable) instead of showing a grey Google grid.
 */
export function MapBase(props: MapProps) {
  if (MAPS_CONFIGURED) return <GoogleBase {...props} />
  return <TileMap {...props} />
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.mapBase },
})
