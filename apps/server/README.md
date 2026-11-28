# @den/server

Authoritative DEN game server: Node 22 + TypeScript, plain `ws`, in-memory live
games, Postgres for identity/game records/replays.

## Run

```sh
pnpm install
pnpm --filter @den/server dev        # tsx watch, http://localhost:8787
pnpm --filter @den/server start
pnpm --filter @den/server typecheck
pnpm --filter @den/server test
```

Environment (see the root `.env.example`):

| Variable | Default | Notes |
| --- | --- | --- |
| `PORT` | `8787` | HTTP + WebSocket port |
| `HOST` | `0.0.0.0` | bind address |
| `DATABASE_URL` | unset | unset = in-memory store (no Postgres needed) |
| `TOKEN_SECRET` | generated in dev | required (>=32 bytes) when `NODE_ENV=production` |
| `LOG_LEVEL` | `info` | `debug`/`info`/`warn`/`error` |
| `JOIN_ATTEMPTS_PER_MINUTE` | `10` | per device and per IP |
| `LOBBY_DISCONNECT_GRACE_MS` | `60000` | pre-game disconnect removal |
| `REPLAY_RETENTION_DAYS` | `30` | hourly cleanup |
| `TICK_MS` | `1000` | engine tick interval (tests use 50) |

Endpoints: `GET /healthz` -> `{"status":"ok"}`; `WS /ws` for the protocol in
`@den/shared/src/protocol.ts`.

## Layout

- `src/server.ts` — HTTP/WS wiring, hello/token auth, frame validation, heartbeat, shutdown.
- `src/roommanager.ts` — room registry, code/player lookups, join limits, replay access, dispatch.
- `src/room.ts` — lobby membership, host controls, engine driving, 1 Hz ticker, view diffing, replay capture.
- `src/send.ts` — the single outbound chokepoint; every frame goes through `send()`.
- `src/store/` — `Store` interface, memory implementation, Postgres implementation, SQL migration runner.
- `migrations/` — plain SQL, applied on boot.
- `test/` — real-socket integration suites, including the socket-level leak invariant.

## Invariants

- Live game state is memory-only; Postgres holds players, finished games and gzipped replays.
- Client-visible game state comes from `engine.project()` and leaves through `send()` only.
- Raw hider coordinates and lock points never reach another client during a game; the
  socket-level leak test audits every denner/spectator frame.
- Every inbound frame is size-limited (16 KB), zod-validated and rate-limited; repeated
  abuse closes the socket.

## Docker / deploy

```sh
docker compose up --build        # postgres:17 + server, healthchecked
fly deploy                       # uses root fly.toml, region bom; not run by tooling
```

The image is multi-stage (`pnpm deploy --prod`), runs as `node`, and starts with
`node --import tsx src/index.ts` (the repo deliberately has no build step).
