import { createContext, useContext } from 'react'

/**
 * Which base map the overlays are drawn on. The Google provider can host
 * overlays as native map children (so they follow pan/pinch without a JS
 * viewport), while the raster fallback keeps projecting them into Views.
 */
export type MapKind = 'google' | 'tiles'

export const MapKindContext = createContext<MapKind>('tiles')

export function useMapKind(): MapKind {
  return useContext(MapKindContext)
}
