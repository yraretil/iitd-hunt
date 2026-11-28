# Decisions

Judgement calls made where the spec left room. Newest at the bottom of each section.

## Architecture
- **Plain `ws` + own room manager, not Colyseus.** Nearly every outbound payload is role-filtered, so a synced
  state tree would sit unused. One `send(player, msg)` chokepoint makes the "no hider coordinates leak" guarantee
  testable at the socket layer.
- **Pure, deterministic rules engine in `packages/shared`.** No clock or `Math.random` inside; time is passed in and
  randomness comes from a seeded RNG stored in game state. The server mutates one `GameState` per room in place and
  calls `tick` at 1 Hz. `project(state, viewer)` is the only way client-visible state leaves the engine.
- **Game modes are plug-ins** (`GameModeRules` hooks) over a shared core, so Red vs Blue can be added later.
- **No build step for workspace packages.** They export TypeScript sources; the server and simulator run with `tsx`,
  the app bundles them through Metro.
- **Postgres via `postgres.js` with plain SQL migrations**, no ORM.

## Rules
- Count circle is centred on each denner's position when the game starts.
- Tag hit test: `distance <= tagRadius + min(15 m, hypot(accDenner, accHider))`. A hit puts the tagger on a 5 s cooldown.
- Blobs carry opaque ids and no player name, so decoys are indistinguishable from real blobs.
- Manhunt live blob: offset drifts as a bounded smooth random walk with max offset `0.75 × B`, so the real position is
  always inside the blob.
- The tracked-hider meter shows the band plus the direction arrow (when arrows are on) to the nearest tracking denner.
- A new hide circle must lie fully inside the current zone.
- With shrink on, the game ends at the last shrink + one interval (capped by the time limit).
- Hiders never receive other hiders' positions (not even teammates). Denners always see fellow denners.

## UI
- **Light, minimal, rounded floating-pill style** instead of the spec's dark tactical look, following the reference
  designs supplied by the project owner. Role accents stay: denner red, hider cyan. Tabular monospace digits only for
  timers and distances.

## Platform
- Android first. iOS config is kept valid in `app.config.ts` but not built yet.
