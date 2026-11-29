import React, { memo, useCallback, useEffect, useMemo } from 'react'
import {
  Image,
  LayoutChangeEvent,
  StyleProp,
  StyleSheet,
  View,
  ViewStyle,
} from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, { runOnJS, useAnimatedStyle, useSharedValue } from 'react-native-reanimated'
import type { LatLng } from '@den/shared'

import { AppText } from '../ui/Text'
import { colors, radius } from '../ui/tokens'
import { MapKindContext } from './context'
import {
  latLngToWorld,
  MapViewport,
  metresPerPixel,
  project,
  TILE_SIZE,
  unproject,
} from './projection'

export { project, metresPerPixel }
export type { MapViewport }

type TileMapProps = {
  center: LatLng
  zoom: number
  onCenterChange?: (center: LatLng) => void
  onZoomChange?: (zoom: number) => void
  onPress?: (point: LatLng) => void
  interactive?: boolean
  style?: StyleProp<ViewStyle>
  renderOverlay?: (viewport: MapViewport) => React.ReactNode
  wash?: boolean
  attribution?: boolean
  attributionBottom?: number
  attributionTop?: boolean
}

type Tile = { key: string; uri: string; left: number; top: number; size: number }

const mapTiles = (
  center: LatLng,
  zoom: number,
  width: number,
  height: number,
): { tiles: Tile[]; tileZoom: number; tileScale: number } => {
  if (width <= 0 || height <= 0) return { tiles: [], tileZoom: zoom, tileScale: 1 }
  const tileZoom = Math.min(19, Math.ceil(zoom) + 1)
  const tileScale = 2 ** (zoom - tileZoom)
  const tileSize = TILE_SIZE * tileScale
  const centerWorld = latLngToWorld(center, tileZoom)
  const worldLeft = centerWorld.x - width / 2 / tileScale
  const worldTop = centerWorld.y - height / 2 / tileScale
  const minX = Math.floor(worldLeft / TILE_SIZE) - 1
  const maxX = Math.floor((worldLeft + width / tileScale) / TILE_SIZE) + 1
  const minY = Math.floor(worldTop / TILE_SIZE) - 1
  const maxY = Math.floor((worldTop + height / tileScale) / TILE_SIZE) + 1
  const count = 2 ** tileZoom
  const tiles: Tile[] = []

  for (let x = minX; x <= maxX; x += 1) {
    const wrapped = ((x % count) + count) % count
    for (let y = minY; y <= maxY; y += 1) {
      if (y < 0 || y >= count) continue
      const screenX = (x * TILE_SIZE - centerWorld.x) * tileScale + width / 2
      const screenY = (y * TILE_SIZE - centerWorld.y) * tileScale + height / 2
      tiles.push({
        key: `${tileZoom}/${x}/${y}`,
        uri: `https://tile.openstreetmap.org/${tileZoom}/${wrapped}/${y}.png`,
        left: screenX,
        top: screenY,
        size: tileSize,
      })
    }
  }
  return { tiles, tileZoom, tileScale }
}

const TileLayer = memo(function TileLayer({
  center,
  zoom,
  width,
  height,
}: {
  center: LatLng
  zoom: number
  width: number
  height: number
}) {
  const { tiles } = useMemo(
    () => mapTiles(center, zoom, width, height),
    [center, zoom, width, height],
  )
  return (
    <>
      {tiles.map((tile) => (
        <Image
          key={tile.key}
          source={{
            uri: tile.uri,
            headers: { 'User-Agent': 'DEN/0.1 (Android dev build; fallback map)' },
          }}
          style={{
            position: 'absolute',
            left: tile.left - 0.5,
            top: tile.top - 0.5,
            width: tile.size + 1,
            height: tile.size + 1,
          }}
          fadeDuration={0}
          resizeMode="cover"
        />
      ))}
    </>
  )
})

/**
 * Raster fallback used when no Google Maps API key was supplied. OpenStreetMap
 * tiles are washed toward the reference's soft paper palette; production builds
 * with a key render the Google base map instead (see MapBase).
 */
export function TileMap({
  center,
  zoom,
  onCenterChange,
  onZoomChange,
  onPress,
  interactive = true,
  style,
  renderOverlay,
  wash = true,
  attribution = true,
  attributionBottom = 14,
  attributionTop = false,
}: TileMapProps) {
  const [size, setSize] = React.useState({ width: 0, height: 0 })
  const translateX = useSharedValue(0)
  const translateY = useSharedValue(0)
  const startX = useSharedValue(0)
  const startY = useSharedValue(0)
  const pinchStartZoom = useSharedValue(zoom)

  const viewport: MapViewport = useMemo(
    () => ({ center, zoom, width: size.width, height: size.height }),
    [center, size.height, size.width, zoom],
  )

  useEffect(() => {
    translateX.value = 0
    translateY.value = 0
  }, [center.lat, center.lng, translateX, translateY, zoom])

  const commitPan = useCallback(
    (dx: number, dy: number) => {
      if (!onCenterChange || (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5)) {
        translateX.value = 0
        translateY.value = 0
        return
      }
      const next = unproject(
        { x: size.width / 2 - dx, y: size.height / 2 - dy },
        viewport,
      )
      onCenterChange(next)
    },
    [onCenterChange, size.height, size.width, translateX, translateY, viewport],
  )

  const handleTap = useCallback(
    (x: number, y: number) => {
      if (!onPress) return
      onPress(unproject({ x, y }, viewport))
    },
    [onPress, viewport],
  )

  const commitZoom = useCallback(
    (next: number) => {
      if (!onZoomChange) return
      const clamped = Math.max(11, Math.min(19, Number(next.toFixed(2))))
      if (Math.abs(clamped - zoom) < 0.05) return
      onZoomChange(clamped)
    },
    [onZoomChange, zoom],
  )

  const gesture = useMemo(() => {
    const pan = Gesture.Pan()
      .enabled(interactive)
      .maxPointers(1)
      .minDistance(4)
      .onBegin(() => {
        startX.value = translateX.value
        startY.value = translateY.value
      })
      .onUpdate((event) => {
        translateX.value = startX.value + event.translationX
        translateY.value = startY.value + event.translationY
      })
      .onEnd((event) => {
        runOnJS(commitPan)(event.translationX, event.translationY)
      })
    const tap = Gesture.Tap()
      .maxDistance(10)
      .onEnd((event, success) => {
        if (success) runOnJS(handleTap)(event.x, event.y)
      })
    const pinch = Gesture.Pinch()
      .enabled(interactive && onZoomChange !== undefined)
      .onBegin(() => {
        pinchStartZoom.value = zoom
      })
      .onUpdate((event) => {
        runOnJS(commitZoom)(pinchStartZoom.value + Math.log2(Math.max(0.2, event.scale)))
      })
    return Gesture.Simultaneous(pinch, Gesture.Exclusive(pan, tap))
  }, [
    commitPan,
    commitZoom,
    handleTap,
    interactive,
    onZoomChange,
    pinchStartZoom,
    startX,
    startY,
    translateX,
    translateY,
    zoom,
  ])

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }, { translateY: translateY.value }],
  }))

  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout
    setSize((current) =>
      current.width === width && current.height === height ? current : { width, height },
    )
  }

  return (
    <View style={[styles.root, style]} onLayout={onLayout}>
      <Animated.View style={[StyleSheet.absoluteFill, animatedStyle]}>
        <GestureDetector gesture={gesture}>
          <View style={StyleSheet.absoluteFill} collapsable={false}>
            <TileLayer
              center={center}
              zoom={zoom}
              width={size.width}
              height={size.height}
            />
          </View>
        </GestureDetector>
        {wash ? <View pointerEvents="none" style={styles.wash} /> : null}
        <MapKindContext.Provider value="tiles">
          <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
            {size.width > 0 ? renderOverlay?.(viewport) : null}
          </View>
        </MapKindContext.Provider>
      </Animated.View>
      {attribution ? (
        <View
          pointerEvents="none"
          style={[
            styles.attribution,
            attributionTop ? { top: 8 } : { bottom: attributionBottom },
          ]}
        >
          <AppText variant="small" style={styles.attributionText}>
            © OpenStreetMap
          </AppText>
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#ECEBE4',
    overflow: 'hidden',
  },
  wash: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.mapWash,
  },
  attribution: {
    position: 'absolute',
    left: 12,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.full,
    backgroundColor: 'rgba(255,255,255,0.82)',
  },
  attributionText: {
    fontSize: 13,
    lineHeight: 16,
    color: colors.muted,
  },
})
