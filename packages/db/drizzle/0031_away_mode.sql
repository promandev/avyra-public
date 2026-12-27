CREATE TABLE IF NOT EXISTS "away_mode" (
  "household_id" text PRIMARY KEY NOT NULL REFERENCES "households"("id") ON DELETE CASCADE,
  "status" text DEFAULT 'off' NOT NULL,
  "settings" jsonb,
  "snapshot" jsonb,
  "progress" jsonb,
  "activated_at" timestamp with time zone,
  "updated_by_user_id" text REFERENCES "users"("id") ON DELETE SET NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "away_mode_status_chk" CHECK ("status" IN ('off', 'on', 'restoring'))
);
