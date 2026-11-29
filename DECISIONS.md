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

## Security
- **Randomness is injected, not seeded, in production.** `createGame` still defaults to the seeded RNG so tests are
  deterministic, but the server injects a buffered `node:crypto` RNG and a 128-bit crypto `idGen`. Blob offsets, decoy
  points and opaque ids therefore cannot be recovered from the 32-bit room seed (C1). The room seed is kept only as
  metadata; it feeds no published value.
- **Disputes: active immediately, auto-uphold on timeout.** A disputed hider leaves `pending_tag` at once so the tag
  rules cannot be dodged. The tag stands after `tagDisputeSec` (60 s default); a host who is the disputing hider cannot
  rule on it. A second physical tag on a disputing hider upholds the earlier tag immediately (evidence, not a
  violation). Open disputes are projected only to the host (`view.disputes`).
- **Low accuracy escalates to location loss.** A 60 s run above `maxAccuracyM` starts the existing `location_off`
  timer; it never eliminates a single bad fix. A usable fix clears both flags and the timer.
- **Lobby browser privacy.** Public listings use five buckets and a fixed per-lobby 300–600 m offset; `list_lobbies` is
  limited to 6/min per device and IP. We did **not** add a server-side "query point must be near your last fix" check:
  the home/browser screen has no authoritative fix outside a room, and the coarse bucket + offset + rate limit removes
  the trilateration oracle the review demonstrated.
- **Teleporting:** plausibility is measured on server arrival time, capped at a 10 s gap for a single jump and 30 s for
  the displacement window, with an accuracy-derived slack. Client `fix.ts` is only a hint, clamped to ±5 s future /
  60 s past; rule timing never uses it.
- **Retention is whole-row.** After `REPLAY_RETENTION_DAYS`, finished `games` (including `settings.playArea.center`),
  their `game_players` rows and replays are deleted, then players with no remaining game history. Kicks delete the
  `game_players` row immediately, so a removed player cannot read the replay later.
- **Settings floors are a privacy boundary.** `blobRadius ≥ max(50, 2 × hideRadius)`, every compass band ≥ 20 m with
  `burning ≥ 15`, headstart ≥ 1 s. The mobile advanced settings mirror the same floors so the UI cannot submit a valid-
  looking but rejected patch.
- **Android:** `SYSTEM_ALERT_WINDOW` is stripped from the main manifest by a config plugin and kept only in the debug
  manifest; `killServiceOnDestroy: true` stops foreground GPS when the task is swiped away. Release builds require
  `wss://`. Because `expo prebuild` overwrites `NODE_ENV` to `development`, local release verification uses
  `DEN_RELEASE_BUILD=1` (EAS sets `EAS_BUILD`/`EAS_BUILD_PROFILE` automatically).
- **Join errors and proxies.** All non-joinable lobby states return the same `join_unavailable` after 120 ms. Forwarded
  headers are trusted only with `TRUST_PROXY=1` (Fly sets it; compose defaults to 0). Device ids are still client-chosen;
  per-socket, per-device, per-IP and global budgets bound fresh-identity enumeration, but a determined attacker can
  rotate devices. Binding device ids to a server cookie on first `hello` is left as a follow-up because it changes the
  anonymous-identity contract.
- **Origin policy.** A missing `Origin` is allowed (native clients). An explicit `ALLOWED_ORIGINS` entry wins; otherwise
  the Origin must match the request `Host`. React Native sends the server's own origin by default, so same-host stays
  working while foreign browser pages are rejected.

### Accepted residuals
- **M8 (compass close-range inference):** accepted as designed. The 45° sectors and 5 s cadence are the intended hunt
  aid; the report's 1 m rangefinder was enabled by the M7 settings hole, which is now closed. Changing to four 90°
  sectors or per-reading jitter would alter the game contract and the bot/compass tests, and the orchestrator brief did
  not decide it. Quantified residual stays: a denner within ~60 m can localise a stationary hider to ≤20 m in about
  four readings.
- **L4 (`now` millisecond precision):** views are published on the 1 Hz tick, so the residual is a normal update
  cadence, not a per-fix side channel. Rounding `now` would break client timers without changing the information a
  1 Hz observer already has.
- **L7 (Google Maps key):** the key must be restricted in GCP (package + release SHA-1) and rotated if `.env` was ever
  shared; the repository cannot verify or rotate it. The generated `android/` directory remains gitignored.
- **C1 replay/id side channel:** a *finished* replay intentionally contains exact paths and lock points for its
  players. Access is membership-gated and retention-bounded; this is not a live-game leak.
