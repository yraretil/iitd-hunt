const fs = require('node:fs')
const path = require('node:path')
const { withDangerousMod } = require('@expo/config-plugins')

const SYSTEM_ALERT_WINDOW = 'android.permission.SYSTEM_ALERT_WINDOW'

/**
 * Draw-over-other-apps is a dev-menu convenience, never a shipping permission.
 * Expo's template adds it to the main manifest. Remove it from main entirely so
 * no release variant (and no plain prebuild) can request or even mention it;
 * the debug manifest written by withCleartextDebug keeps it for the dev menu.
 *
 * This is a dangerous mod because the core `blockedPermissions` pass runs after
 * ordinary `withAndroidManifest` mods and would otherwise leave a
 * `tools:node="remove"` marker (still the string) in the main manifest.
 */
module.exports = function withSystemAlertWindow(config) {
  return withDangerousMod(config, [
    'android',
    async (cfg) => {
      const manifestPath = path.join(
        cfg.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'AndroidManifest.xml',
      )
      if (!fs.existsSync(manifestPath)) return cfg
      const xml = fs.readFileSync(manifestPath, 'utf8')
      const cleaned = xml
        .split(/\r?\n/)
        .filter((line) => !line.includes(SYSTEM_ALERT_WINDOW))
        .join('\n')
      if (cleaned !== xml) fs.writeFileSync(manifestPath, cleaned)
      return cfg
    },
  ])
}
