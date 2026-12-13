CREATE TABLE IF NOT EXISTS "family_challenges" (
  "id" text PRIMARY KEY NOT NULL,
  "household_id" text NOT NULL REFERENCES "households"("id") ON DELETE CASCADE,
  "member_id" text NOT NULL REFERENCES "family_members"("id") ON DELETE CASCADE,
  "title" text NOT NULL,
  "emoji" text,
  "weekdays" smallint[] NOT NULL,
  "sort_order" integer NOT NULL DEFAULT 0,
  "created_by_user_id" text REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "family_challenges_title_chk" CHECK (char_length("title") BETWEEN 1 AND 60),
  CONSTRAINT "family_challenges_weekdays_chk" CHECK (cardinality("weekdays") > 0)
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "family_challenges_household_idx" ON "family_challenges" ("household_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "family_challenge_marks" (
  "challenge_id" text NOT NULL REFERENCES "family_challenges"("id") ON DELETE CASCADE,
  "day" date NOT NULL,
  "level" text NOT NULL,
  "marked_at" timestamp with time zone NOT NULL DEFAULT now(),
  "by_user_id" text REFERENCES "users"("id") ON DELETE SET NULL,
  "by_kiosk_id" text REFERENCES "kiosk_devices"("id") ON DELETE SET NULL,
  PRIMARY KEY ("challenge_id", "day"),
  CONSTRAINT "family_challenge_marks_level_chk" CHECK ("level" IN ('green', 'orange', 'red'))
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "family_rewards" (
  "member_id" text PRIMARY KEY NOT NULL REFERENCES "family_members"("id") ON DELETE CASCADE,
  "household_id" text NOT NULL REFERENCES "households"("id") ON DELETE CASCADE,
  "goal" integer NOT NULL,
  "prize" text NOT NULL DEFAULT '',
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "family_rewards_goal_chk" CHECK ("goal" BETWEEN 1 AND 200),
  CONSTRAINT "family_rewards_prize_chk" CHECK (char_length("prize") <= 80)
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "family_rewards_household_idx" ON "family_rewards" ("household_id");
