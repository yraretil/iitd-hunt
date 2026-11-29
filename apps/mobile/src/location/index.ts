import { useGameTracking } from './useGameTracking'
import {
  cleanupStaleGameTracking,
  flushBufferedLocation,
  isGameTrackingApplied,
  LOCATION_TASK,
  refreshGameTracking,
  startGameTracking,
  stopGameTracking,
  updateTrackingProfile,
} from './tracking'
import { profileFor, EDGE_HOLD_MS, HIGH_PROFILE, BALANCED_PROFILE } from './profiles'
import type { TrackingProfile, TrackingProfileKey } from './profiles'

export {
  useGameTracking,
  startGameTracking,
  stopGameTracking,
  updateTrackingProfile,
  refreshGameTracking,
  cleanupStaleGameTracking,
  flushBufferedLocation,
  isGameTrackingApplied,
  LOCATION_TASK,
  profileFor,
  HIGH_PROFILE,
  BALANCED_PROFILE,
  EDGE_HOLD_MS,
}
export type { TrackingProfile, TrackingProfileKey }
