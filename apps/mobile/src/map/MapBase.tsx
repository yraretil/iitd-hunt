import React, { memo, useMemo, useState } from 'react'
import { LayoutChangeEvent, StyleProp, StyleSheet, View, ViewStyle } from 'react-native'
import MapView, { PROVIDER_GOOGLE } from 'react-native-maps'
import type { LatLng } from '@den/shared'

import { MAPS_CONFIGURED } from '../constants/env'
import { lightMapStyle } from './mapStyle'
import {
  MapViewport,
  regionFromViewport,
} from './projection'
import { TileMap } from './TileMap'

type MapProps = {
  center: LatLng
  zoom: number
  onCenterChange?: (center: LatLng) => void
  onPress?: (point: LatLng) => void
  interactive?: boolean
  style?: StyleProp<ViewStyle>
  renderOverlay?: (viewport: MapViewport) => React.ReactNode
  attributionBottom?: number
  attributionTop?: boolean
}

const GoogleBase = memo(function GoogleBase({
  center,
  zoom,
  onCenterChange,
  onPress,
  interactive = true,
  style,
  renderOverlay,
}: MapProps) {
  const [size, setSize] = useState({ width: 0, height: 0 })
  const viewport = useMemo<MapViewport>(
    () => ({ center, zoom, width: size.width, height: size.height }),
    [center, size.height, size.width, zoom],
  )
  const region = useMemo(() => regionFromViewport(viewport), [viewport])

  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout
    setSize((current) =>
      current.width === width && current.height === height ? current : { width, height },
    )
  }

  return (
    <View style={[styles.root, style]} onLayout={onLayout}>
      <MapView
        provider={PROVIDER_GOOGLE}
        style={StyleSheet.absoluteFill}
        initialRegion={region}
        region={region}
        customMapStyle={lightMapStyle}
        scrollEnabled={interactive}
        zoomEnabled={false}
        rotateEnabled={false}
        pitchEnabled={false}
        toolbarEnabled={false}
        showsCompass={false}
        showsMyLocationButton={false}
        showsUserLocation={false}
        onPress={(event) => {
          const coordinate = event.nativeEvent.coordinate
          onPress?.({ lat: coordinate.latitude, lng: coordinate.longitude })
        }}
        onRegionChangeComplete={(next) => {
          if (!interactive || !onCenterChange) return
          onCenterChange({ lat: next.latitude, lng: next.longitude })
        }}
      />
      <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
        {size.width > 0 ? renderOverlay?.(viewport) : null}
      </View>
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
  root: { flex: 1, backgroundColor: '#ECEBE4' },
})
