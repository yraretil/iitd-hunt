-- Starting role per player, used to label a player's result in game history.
-- Nullable: rows created before this migration keep the old behaviour
-- (`myResult: 'unknown'`) and are never rewritten.

alter table game_players add column if not exists role text;
