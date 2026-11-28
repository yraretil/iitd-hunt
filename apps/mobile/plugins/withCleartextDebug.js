const fs = require('node:fs')
const path = require('node:path')
const { withDangerousMod } = require('@expo/config-plugins')

/**
 * Metro and the dev game server are reached over ws:// on the LAN while
 * developing. Android blocks cleartext traffic by default for API 28+, so allow
 * it in the debug manifest only. Release builds inherit the secure default.
 */
module.exports = function withCleartextDebug(config) {
  return withDangerousMod(config, [
    'android',
    async (cfg) => {
      const debugDir = path.join(cfg.modRequest.platformProjectRoot, 'app', 'src', 'debug')
      const manifestPath = path.join(debugDir, 'AndroidManifest.xml')
      fs.mkdirSync(debugDir, { recursive: true })

      if (!fs.existsSync(manifestPath)) {
        fs.writeFileSync(
          manifestPath,
          `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:tools="http://schemas.android.com/tools">
  <uses-permission android:name="android.permission.SYSTEM_ALERT_WINDOW"/>
  <application
      android:usesCleartextTraffic="true"
      tools:targetApi="28"
      tools:ignore="GoogleAppIndexingWarning" />
</manifest>
`,
        )
        return cfg
      }

      const xml = fs.readFileSync(manifestPath, 'utf8')
      if (xml.includes('usesCleartextTraffic')) return cfg
      fs.writeFileSync(
        manifestPath,
        xml.replace(/<application\b/, '<application\n      android:usesCleartextTraffic="true"'),
      )
      return cfg
    },
  ])
}
