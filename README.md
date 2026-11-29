# DEN

DEN is a real-world GPS hide-and-seek game for Android. Players join a lobby on
their phones, a host draws a play area on the map, and an authoritative server
runs the match: denners hunt, hiders hide or run, and every client only receives
the view its role is allowed to see.

## Modes

- **Hide and Seek.** Denners count inside a small circle during the headstart.
  Each hider walks to a spot and locks a hide circle; denners then see one fuzzy
  blob per hider, never an exact position. Leaving the hide circle after the
  hunt starts eliminates the hider.
- **Manhunt.** Hiders never lock and keep moving. Denners track them with a
  slowly drifting live blob or with quantised hot/cold bands and a coarse
  direction arrow.
- Both modes share lobbies, tagging, decoys, shrinking zones, blackouts, zombie
  mode, late join, reconnects and post-game replays.

## Repository layout

```
apps/
  mobile/           Expo SDK 58 Android app (Expo Router, TypeScript)
  server/           authoritative WebSocket server, 1 Hz game loop
    migrations/     plain SQL, applied on boot
packages/
  shared/           pure deterministic rules engine, geo, fuzzing, schemas
tools/
  sim/              headless bot fleet and IIT Delhi walking graph
```

`packages/shared` exports TypeScript sources directly; there is no workspace
build step. The server and simulator run them through `tsx`, the app through
Metro.

## Requirements

- Node.js 22 or newer (`engines.node` in the root `package.json`).
- pnpm 12.21.0, pinned by `packageManager`. `corepack enable` installs it.
- JDK 17 for the Android Gradle build.
- Android SDK with platform tools, and `ANDROID_HOME` pointing at it.
- An Android device with USB debugging enabled and authorised by `adb`.

## Setup

```bash
corepack enable
pnpm install
cp .env.example .env
```

`.env` is gitignored. It is read by `apps/mobile/app.config.ts` at bundle time
and by Docker Compose for `${...}` substitution. A server started directly with
pnpm reads the process environment only, so export variables in that shell.

| Variable | Used by | Meaning |
| --- | --- | --- |
| `GOOGLE_MAPS_ANDROID_API_KEY` | mobile build | Android Maps SDK key. Optional; empty selects the OpenStreetMap fallback. |
| `DEN_SERVER_URL` | mobile build | WebSocket base baked into the app. Dev default is `ws://<LAN address>:8787`; release builds must use `wss://` or the build fails. |
| `NODE_ENV` | server | `production` enables secret checks and strict boot behaviour. |
| `PORT` | server | HTTP/WebSocket port, default `8787`. |
| `HOST` | server | Bind address, default `0.0.0.0`. |
| `DATABASE_URL` | server | Postgres connection string. Empty selects the in-memory store. |
| `TOKEN_SECRET` | server | HMAC key for player tokens. Required in production, at least 32 bytes. |
| `LOG_LEVEL` | server | `debug`, `info`, `warn` or `error`. |
| `JOIN_ATTEMPTS_PER_MINUTE` | server | Lobby join attempts allowed per device, IP and socket, default `10`. |
| `JOIN_GLOBAL_PER_MINUTE` | server | Whole-server join ceiling, default `240`. |
| `LIST_LOBBIES_PER_MINUTE` | server | Public-lobby listing queries allowed per device and IP, default `6`. |
| `LOBBY_DISCONNECT_GRACE_MS` | server | Grace period before a lobby disconnect removes the player, default `60000`. |
| `REPLAY_RETENTION_DAYS` | server | Age at which replays, finished games and orphaned players are deleted, default `30`. |
| `TRUST_PROXY` | server | Trust `Fly-Client-IP`/`X-Forwarded-For` for rate-limit keys. Set only behind a proxy that overwrites them; default `0`. |
| `ALLOWED_ORIGINS` | server | Extra comma-separated browser Origins accepted on the WebSocket upgrade; same-host origins are always allowed. Empty rejects foreign browsers, default empty. |

Optional extras not present in the example file: `TICK_MS` (server tick, default
`1000`), `DEN_RELEASE_BUILD=1` (local release prebuild; requires a `wss://`
`DEN_SERVER_URL`), `EXPO_PUBLIC_DEN_DEV_TOOLS=1` (dev tools, see below) and
`EXPO_PUBLIC_DEN_FORCE_FALLBACK_MAP=1` (force OSM tiles in a keyed build).

### Google Maps key

1. In Google Cloud, enable **Maps SDK for Android** and create an API key.
2. Restrict it to Android apps: package name `app.den.game` and the SHA-1 of the
   signing certificate. For a debug build:

   ```bash
   keytool -list -v -keystore ~/.android/debug.keystore \
     -alias androiddebugkey -storepass android -keypass android
   ```

3. Put the key in `.env` as `GOOGLE_MAPS_ANDROID_API_KEY` and rebuild the native
   project; the key is injected into the Android manifest by
   `apps/mobile/plugins/withGoogleMaps.js`, not into JavaScript.

With no key the app sets `mapsConfigured: false` and `MapBase` renders the
OpenStreetMap raster fallback (`TileMap`) instead of Google Maps. The plugin
still writes a placeholder manifest key, because the native Maps SDK throws at
startup if the metadata entry is missing entirely.

## Run the server

In-memory store, no database (omit `DATABASE_URL`):

```bash
pnpm --filter @den/server dev      # tsx watch; use `start` without watch
```

Postgres, with the server and database in containers:

```bash
docker compose up --build
```

Compose does not publish the Postgres port; only the server container reaches
it, at `postgres:5432`. To run the server on the host against your own Postgres,
export `DATABASE_URL` and start the dev server:

```bash
export DATABASE_URL=postgres://den:den@localhost:5432/den
pnpm --filter @den/server dev
```

Migrations in `apps/server/migrations` run automatically on boot, once each,
inside a transaction, tracked by a `schema_migrations` table. There is no
separate migrate command. The server exposes WebSocket upgrades on `/ws` and a
plain `GET /healthz`.

## Run the Android app

```bash
cd apps/mobile
npx expo prebuild -p android --clean        # or: pnpm --filter @den/mobile prebuild
cd android
export JAVA_HOME=/path/to/jdk-17
export ANDROID_HOME=$HOME/Android/Sdk
./gradlew app:installDebug --no-daemon
```

`pnpm --filter @den/mobile android` (`expo run:android`) builds, installs and
launches in one step. The native `android/` and `ios/` directories are generated
and gitignored.

The debug build loads JavaScript from Metro over USB. With
`DEN_SERVER_URL=ws://localhost:8787` in the root `.env`:

```bash
adb reverse tcp:8081 tcp:8081
adb reverse tcp:8787 tcp:8787
cd apps/mobile
EXPO_PUBLIC_DEN_DEV_TOOLS=1 npx expo start --port 8081 --localhost
```

If several devices are attached, pass `-s <serial>` to each `adb` command. On a
device that reaches the server over Wi-Fi instead, set `DEN_SERVER_URL` to the
host's LAN address and skip the 8787 reverse. The client appends `/ws` when the
URL has no path.

`EXPO_PUBLIC_DEN_DEV_TOOLS=1` adds the developer sheet, including the tap-to-set
GPS override. It is debug-only: Metro resolves the `@dev-tools` alias to
`src/dev-stub` unless the flag is set and `NODE_ENV` is not `production`, and
`DEV_TOOLING = __DEV__ && flag` lets the minifier drop the module from release
bundles. The override is not present in a release build.

Battery measurement while a game runs:

```bash
apps/mobile/scripts/battery.sh 10          # minutes; optional output directory
```

## Simulator

`tools/sim` drives real protocol clients against a running server. Bots only
read their own `PlayerView`; they get no server state and no hider coordinates.

```bash
# fully bot-hosted game, starts immediately
pnpm sim -- --all-bots --bots 6 --preset battle_royale

# bot-hosted game with a shorter manhunt, for smoke tests
pnpm sim -- --host --bots 4 --mode manhunt --headstart 20 --time-limit 180 --radius 450

# join a human host's lobby by code
pnpm sim -- --join ABC234 --bots 4 --roles auto
```

`--host` prints the lobby code and starts when a phone joins or after
`--start-after` seconds (default `60`). `--all-bots` starts at once and is the
only mode where `--speed` above `1` is accepted. Other flags: `--seed`,
`--preset quick_hs|classic_manhunt|battle_royale`, `--time-limit`,
`--headstart`, `--radius` (100-5000 m), `--skill easy|normal|hard|0..1`,
`--aggression 0..1`, `--area iitd` and `--geojson PATH` to export the tracks
after the game. Only the bundled IIT Delhi graph is supported.

## Tests and typecheck

```bash
pnpm test          # every package that defines a test script
pnpm typecheck     # every package that defines a typecheck script
```

Per package: `pnpm --filter @den/shared test`,
`pnpm --filter @den/server test`, `pnpm --filter @den/sim test` and
`pnpm --filter @den/mobile typecheck`. The simulator's integration test boots a
real server in-process with a compressed clock.

## Host from your laptop

Free and fast for local play: the server runs on your machine and an ngrok
static domain gives it a permanent `wss://` address that phones reach from any
network.

One-time setup:

1. Install Docker and [ngrok](https://ngrok.com/download), then
   `ngrok config add-authtoken <token>`.
2. Claim the free static domain in the ngrok dashboard (Domains) and set
   `DEN_PUBLIC_DOMAIN` in `.env`.
3. Build the APK once and share `dist/den.apk`:

   ```sh
   pnpm apk
   ```

Before playing:

```sh
pnpm serve
```

This starts Postgres in Docker (data kept in the `den_pgdata` volume), the
server in production mode, and the tunnel. `TOKEN_SECRET` and
`POSTGRES_PASSWORD` are generated into `.env` on first run. Ctrl-C stops
everything. Keep the laptop awake and online during a game.

The APK is signed with the template debug key, which is fine for sideloading
to friends. Use a private upload key before publishing to the Play Store.

## Deploy

`fly.toml` deploys the server image to Fly.io as `den-server` in `bom`, with a
health check on `/healthz`. Provision Postgres separately and set the secrets
before deploying:

```bash
fly secrets set TOKEN_SECRET=replace-with-32-plus-random-bytes \
  DATABASE_URL=replace-with-postgres-url
fly deploy
```

Secrets used in production: `TOKEN_SECRET` (required) and `DATABASE_URL`.
`NODE_ENV`, `PORT` and `LOG_LEVEL` come from `fly.toml`. Without `DATABASE_URL`
the server boots with the in-memory store and loses all data on restart.

## Privacy and anti-cheat

- The server is authoritative. Clients send their own location and intents
  (lock, relocate, tag, decoy); all rules run server-side at 1 Hz and each
  client receives only a role-filtered projection.
- Hider coordinates are never sent to another client during a game. This is
  enforced structurally by a socket-level test in `apps/server/test/leak.test.ts`
  and by a randomised engine test over 200 seeds per mode in
  `packages/shared/test/engine/leak.test.ts`.
- Positions are fuzzed before they leave the engine. Hide-and-seek blobs use a
  fixed random offset that keeps the hide circle inside the blob; manhunt blobs
  drift as a bounded random walk, so the real point stays inside but cannot be
  recovered by averaging. Decoy blobs carry opaque ids and are indistinguishable
  from real ones.
- Location is collected only while a game is active. Foreground and background
  tracking start when the player enters a game and stop on leave or game end;
  permissions are limited to location, the foreground service, notifications and
  vibration, and everything else is explicitly blocked.
- Mocked locations and poor-accuracy fixes are reported to the engine and are
  never used to eliminate a player. Identity is an anonymous device id; the
  server stores only its hash and issues HMAC-signed tokens.
- Replays are visible only to participants, are stored compressed, and are
  deleted after `REPLAY_RETENTION_DAYS` (default 30).

## iOS

iOS is not built or tested yet. `app.config.ts` keeps a valid iOS config
(bundle identifier `app.den.game`, location usage strings, background location
mode, Google Maps key) and the shared code has no Android-only assumptions, so
an iOS target can be generated with `expo prebuild -p ios` when needed.
