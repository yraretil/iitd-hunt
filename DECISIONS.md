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
- **History and replays share the live socket.** `list_my_games`/`my_games` and `get_replay`/`replay` are parsed by
  `src/net` like every other frame; there is no second WebSocket to pause the game connection or replace the player.
  Pending requests are resent after a reconnect, and `not_available` (replay row not written yet) is retried three
  times at 1.7 s, just above the server's 1.5 s replay cooldown.
- **Locations only update their own view immediately; everyone else waits for the tick.** A plain fix moves a dot, not
  a rule: the room projects the sender only when the fix produced a lock/flag/elimination/notice, and rebuilds the
  other views in the 1 Hz tick. Locks, tags, relocations, decoys, flags and phase changes still broadcast at once.

## Rules
- Count circle is centred on each denner's position when the game starts.
- Tag hit test: `distance <= tagRadius + min(15 m, hypot(accDenner, accHider))`. A hit puts the tagger on a 5 s cooldown.
- Blobs carry opaque ids and no player name, so decoys are indistinguishable from real blobs.
- Manhunt live blob: offset drifts as a bounded smooth random walk with max offset `0.75 × B`, so the real position is
  always inside the blob.
- **Auto-lock clamps into the zone.** At headstart end a hider's lock uses their current fix when the hide circle fits;
  otherwise its centre moves radially to the nearest point at `zone.radius - hideRadius` from the zone centre. The
  audit event is marked `clamped: true`. A zone smaller than the hide circle falls back to the zone centre (such a zone
  cannot contain any valid lock) and normal blackout/zone checks still apply.
- **Manhunt drift is slow and starts away from the truth.** OU velocity `tau 300 s`, `sigma 0.04 m/s`, speed cap
  0.4 m/s; the initial offset radius is 40-100 % of the 45 m cap, so it never starts within 18 m of the real point.
  Measured 10-minute time-mean within 10 m for 1.7 % of 2000 seeds and 2.5 % of 200 engine seeds (median ~33 m),
  under the DESIGN ≤ 5 % bound. Starting at the absolute speed cap was the real cause of the old 8 % result: a fast
  initial velocity survived for a whole time constant and let the mean wander back across zero.
- The tracked-hider meter shows the band plus the direction arrow (when arrows are on) to the nearest tracking denner.
- A new hide circle must lie fully inside the current zone.
- With shrink on, the game ends at the last shrink + one interval (capped by the time limit).
- Hiders never receive other hiders' positions (not even teammates). Denners always see fellow denners.

## UI
- **Light, minimal, rounded floating-pill style** instead of the spec's dark tactical look, following the reference
  designs supplied by the project owner. Role accents stay: denner red, hider cyan. Tabular monospace digits only for
  timers and distances.
- **Replay controls are compact.** Six speed segments share a fixed row (11.5 pt labels, no zoom +/- buttons), and
  crowded player name pills are hidden until their head is tapped.
- **The map style hides neighborhood and POI labels.** Google renders area names in both scripts as stacked lines;
  hiding `administrative.neighborhood` and `poi` labels removes the duplication and most clutter while keeping roads,
  water, parks and locality labels.

## Platform
- Android first. iOS config is kept valid in `app.config.ts` but not built yet.
