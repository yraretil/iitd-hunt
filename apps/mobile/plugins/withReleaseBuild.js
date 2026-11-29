const fs = require('node:fs')
const path = require('node:path')
const { withDangerousMod, withGradleProperties } = require('@expo/config-plugins')

const MARKER = '# DEN release keep rules'

/**
 * R8 strips classes that are only reached through reflection. WorkManager
 * (pulled in by expo-notifications / task manager) instantiates its Room
 * database as `WorkDatabase_Impl` by name, so a minified release crashes at
 * startup without these rules.
 */
const KEEP_RULES = `
${MARKER}
-keep class * extends androidx.room.RoomDatabase { <init>(); }
-keep class androidx.work.impl.** { *; }
-keep class androidx.startup.** { *; }
`

/** Real Android phones are ARM. Emulator ABIs only bloat the release APK. */
const ARCHITECTURES = 'armeabi-v7a,arm64-v8a'

module.exports = function withReleaseBuild(config) {
  config = withGradleProperties(config, (cfg) => {
    const props = cfg.modResults
    const existing = props.find((p) => p.type === 'property' && p.key === 'reactNativeArchitectures')
    if (existing) existing.value = ARCHITECTURES
    else props.push({ type: 'property', key: 'reactNativeArchitectures', value: ARCHITECTURES })
    return cfg
  })

  return withDangerousMod(config, [
    'android',
    async (cfg) => {
      const rulesPath = path.join(cfg.modRequest.platformProjectRoot, 'app', 'proguard-rules.pro')
      const current = fs.existsSync(rulesPath) ? fs.readFileSync(rulesPath, 'utf8') : ''
      if (!current.includes(MARKER)) fs.writeFileSync(rulesPath, current + KEEP_RULES)
      return cfg
    },
  ])
}
