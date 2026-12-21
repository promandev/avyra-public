-- Rotación de juegos y lista de canales seguidos.
ALTER TABLE "streaming_miner_snapshot" ADD COLUMN IF NOT EXISTS "drops_on" boolean;
ALTER TABLE "streaming_miner_snapshot" ADD COLUMN IF NOT EXISTS "included_games" jsonb DEFAULT '[]'::jsonb NOT NULL;
ALTER TABLE "streaming_miner_snapshot" ADD COLUMN IF NOT EXISTS "forced_game" text;
ALTER TABLE "streaming_miner_snapshot" ADD COLUMN IF NOT EXISTS "followed_channels" jsonb;
ALTER TABLE "streaming_miner_snapshot" ADD COLUMN IF NOT EXISTS "follow_sessions" jsonb DEFAULT '{}'::jsonb NOT NULL;
ALTER TABLE "streaming_miner_snapshot" ADD COLUMN IF NOT EXISTS "idle_ticks" integer DEFAULT 0 NOT NULL;
