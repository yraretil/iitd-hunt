-- Initial schema: identity, finished-game metadata, and compressed replays.
-- Live game state is intentionally absent: it lives in server memory only.

create table if not exists players (
  id text primary key,
  device_id_hash text not null unique,
  name text not null,
  created_at timestamptz not null,
  last_seen timestamptz not null
);

create index if not exists players_last_seen_idx on players (last_seen);

create table if not exists games (
  id text primary key,
  mode text not null,
  settings jsonb not null,
  started_at timestamptz not null,
  ended_at timestamptz,
  winner text,
  player_ids text[] not null default '{}'
);

create index if not exists games_ended_at_idx on games (ended_at);

create table if not exists game_players (
  game_id text not null references games (id) on delete cascade,
  player_id text not null references players (id) on delete cascade,
  primary key (game_id, player_id)
);

create index if not exists game_players_player_idx on game_players (player_id);

create table if not exists replays (
  game_id text primary key references games (id) on delete cascade,
  data bytea not null,
  created_at timestamptz not null
);

create index if not exists replays_created_at_idx on replays (created_at);
