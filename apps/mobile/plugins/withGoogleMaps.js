const { withAndroidManifest } = require('@expo/config-plugins')

/**
 * The react-native-maps native module initialises the Google Maps SDK at app
 * start even when no MapView is mounted. If the manifest has no API_KEY
 * meta-data at all, that SDK throws a fatal IllegalStateException. Supplying a
 * placeholder key when the environment has none keeps the fallback map usable
 * and the app alive; a real key is injected when GOOGLE_MAPS_ANDROID_API_KEY is
 * configured at build time.
 */
module.exports = function withGoogleMapsKey(config, { apiKey } = {}) {
  return withAndroidManifest(config, (cfg) => {
    const application = cfg.modResults.manifest.application?.[0]
    if (!application) return cfg
    if (!application['meta-data']) application['meta-data'] = []
    const key = apiKey || 'AIzaSyDEN-no-google-maps-key-dev-build'
    const existing = application['meta-data'].find(
      (item) => item.$?.['android:name'] === 'com.google.android.geo.API_KEY',
    )
    if (existing) {
      existing.$['android:value'] = key
    } else {
      application['meta-data'].push({
        $: {
          'android:name': 'com.google.android.geo.API_KEY',
          'android:value': key,
        },
      })
    }
    return cfg
  })
}
