const { withMainApplication } = require('@expo/config-plugins')

const MARKER = '// DEN: IPv4-first websocket DNS'

/**
 * Some Wi-Fi networks (hostels, campuses) advertise IPv6 but drop it. OkHttp
 * then spends its 10 s connect timeout on every AAAA record before trying
 * IPv4, so the game socket sits on "Connecting" for close to a minute. Try
 * IPv4 addresses first; IPv6 stays as the fallback for v6-only networks.
 */
const SETUP = `
    ${MARKER}
    com.facebook.react.modules.websocket.WebSocketModule.setCustomClientBuilder { builder ->
      builder.dns(object : okhttp3.Dns {
        override fun lookup(hostname: String): List<java.net.InetAddress> =
          okhttp3.Dns.SYSTEM.lookup(hostname).sortedBy { if (it is java.net.Inet4Address) 0 else 1 }
      })
    }`

module.exports = function withIpv4First(config) {
  return withMainApplication(config, (cfg) => {
    const src = cfg.modResults.contents
    if (!src.includes(MARKER)) {
      cfg.modResults.contents = src.replace(/super\.onCreate\(\)/, (m) => m + SETUP)
    }
    return cfg
  })
}
