# Changelog

## Phase 9 — Security hardening

### Security
- **C1 — no seed-recoverable locations.** `createGame` accepts injected `rng` and `idGen`; the server feeds every
  game a buffered `node:crypto` RNG and 128-bit crypto ids for blobs, decoys and tags. The 32-bit room seed no longer
  drives any published value, so the published blob-id/offset seed-recovery attack is gone. Regression:
  `apps/server/test/privacy.test.ts`.
- **H1 — disputes are not immunity.** A disputed hider returns to `active` immediately, can be tagged again, and the
  tag auto-upstands after `tagDisputeSec` (default 60 s) if the host does not rule. The host cannot clear a tag against
  themselves; open disputes are projected to the host and shown in the host panel/banner. Tests: `tagging.test.ts`,
  `dispute-end.test.ts`.
- **H2 — low accuracy is not immunity.** A run of fixes above `maxAccuracyM` escalates to `location_off` after 60 s and
  then follows the normal eliminate timer. A single bad fix still never eliminates. Test: `anti-cheat.test.ts`.
- **H3 — decoy order no longer leaks.** Published blobs are sorted by opaque id, so a decoy is not always after the real
  blobs. Test: `decoy.test.ts`.
- **H4 — lobby browser is coarse.** Distances are five fixed buckets with a fixed 300–600 m per-lobby offset, and
  `list_lobbies` is rate limited per device and IP. Tests: `lobbies.test.ts`, `privacy.test.ts`.
- **M1/L2 — join oracle and spoofable limits.** Unknown, full, started and ended lobbies share one generic
  `join_unavailable` response after a constant delay; joins are limited per socket, device, IP and globally;
  `X-Forwarded-For`/`Fly-Client-IP` are trusted only with `TRUST_PROXY=1`.
- **M2 — teleport detection.** A single impossible jump flags `speed` immediately, a 30 s displacement window catches
  jump-then-sit, and client `fix.ts` is clamped to `[server now − 60 s, server now + 5 s]`.
- **M3/M4 — Android manifest and service.** `SYSTEM_ALERT_WINDOW` is removed from the main manifest (debug keeps it for
  the developer menu) and the foreground location service now stops when the app is destroyed.
- **M5/M6 — retention and moderation.** The 30-day cleanup deletes finished-game metadata (including the play-area
  centre) and orphaned players with the replay; a kicked player is removed from the game row and loses replay access.
- **M7 — settings floors.** `blobRadius ≥ max(50, 2 × hideRadius)`, compass bands at least 20 m wide with
  `burning ≥ 15`, and a non-zero headstart.
- **L1/L8 — deploy and release hygiene.** Production refuses the published compose secret, compose binds loopback and
  requires `TOKEN_SECRET`, and release builds require a `wss://` `DEN_SERVER_URL`.
- **L3/L5/L6.** Replay access returns one `not_available` for unknown/forbidden/not-ready games; lobby names are
  deduplicated and frozen per room; foreign browser `Origin`s are rejected on the WebSocket upgrade.

## Phase 8 — Replay
- Compact versioned replay format (delta-encoded tracks) with a shared decoder that reconstructs game state at any
  time; past-games list and replay viewer with role-coloured paths, zone animation, locks, blobs, decoys, tags,
  blackouts and flags on a 1x–32x timeline.

## Phase 7 — Background location and alerts
- Foreground-service location tracking only while a game runs, adaptive GPS profiles, mocked-location and
  location-lost reporting, alert channels and background notifications for proximity, tracking and tags.

## Phases 4–6 — In-game experience
- Map-first game screen: status pill, contextual primary action (lock, relocate, tag, confirm/dispute), decoys,
  players and host panel; zone, next-zone, count/freeze circles, hide circle and fuzzy blobs; hot/cold compass with
  haptics; blackout, outside-zone warning, zombie and spectator transitions; game-over summary.

## Phase 8 — Replays
- Versioned, compact replay documents (`v: 1`): delta-encoded microdegree tracks, event timeline, settings and
  player roles; pure shared decoder/state-at-time helpers with tests against a headless simulated game.
- Server game history (`list_my_games` -> `my_games`) with per-player results, role persistence migration, and a
  payload ceiling for replay frames.
- Mobile past-games list and full-bleed replay viewer: role-coloured real paths, animated zone, locks/blobs, decoys,
  tag pulses, blackouts, flags, event-ticked scrubber, 1x-32x playback and an event sheet.

## Phase 3 — Mobile shell
- Expo app (`apps/mobile`, Android dev build): onboarding, username, home map with nearby public lobbies, join by
  code, lobby room with presets, advanced settings and a draggable play-area circle, in-game map shell.
- Light, rounded floating-pill design system; light Google map style with an OpenStreetMap fallback when no key is set.
- WebSocket client with reconnect and view/patch merging; permission flow requested only when a game starts;
  location-sharing indicator; dev-only tap-to-set GPS override stripped from release bundles.
- Only location, foreground service and notification permissions; everything else explicitly blocked.

## Phase 2 — Server
- Authoritative WebSocket server (`apps/server`): anonymous device identity with signed tokens, private lobbies with
  6-character codes and rate-limited joins, public lobby listing by approximate distance, host controls and host
  transfer, join-in-progress, reconnect to a running game.
- 1 Hz game loop over the shared engine; per-player role-filtered views sent as full snapshots or patches through a
  single outbound chokepoint.
- Postgres persistence (plain SQL migrations) with an in-memory fallback for local dev; replay capture (events plus
  5 s downsampled tracks, gzipped) with 30-day cleanup.
- Socket-level test asserting no hider coordinates reach any other client; Dockerfile, docker-compose, fly.toml (Mumbai).

## Phase 1 — Rules and geo engine
- `packages/shared`: geo maths, seeded RNG, blob fuzzing (static and drifting), hot/cold bands, zone schedule, settings
  with presets, zod protocol schemas.
- Pure deterministic rules engine for Hide & Seek and Manhunt: headstart and count circle, locks and relocations,
  blobs, compass and tracked alerts, tagging with disputes, zombie mode, shrinking zone and blackout, decoys,
  anti-cheat flags, win conditions. Modes are plug-ins.
- Independent spec-driven test suite including a randomized leak test over 200 seeds per mode.
- `tools/sim`: IIT Delhi walking graph, realistic walkers and a GPS noise model; headless GeoJSON track export.
