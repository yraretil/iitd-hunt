# Changelog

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
