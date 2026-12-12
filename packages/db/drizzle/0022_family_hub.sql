ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "push_family" boolean NOT NULL DEFAULT true;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "family_members" (
  "id" text PRIMARY KEY NOT NULL,
  "household_id" text NOT NULL REFERENCES "households"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "kind" text NOT NULL DEFAULT 'adult',
  "color" text NOT NULL,
  "emoji" text,
  "birth_date" date,
  "user_id" text REFERENCES "users"("id") ON DELETE SET NULL,
  "sort_order" integer NOT NULL DEFAULT 0,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "family_members_kind_chk" CHECK ("kind" IN ('adult', 'child'))
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "family_members_household_idx" ON "family_members" ("household_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "family_members_household_user_uniq"
  ON "family_members" ("household_id", "user_id") WHERE "user_id" IS NOT NULL;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "family_events" (
  "id" text PRIMARY KEY NOT NULL,
  "household_id" text NOT NULL REFERENCES "households"("id") ON DELETE CASCADE,
  "title" text NOT NULL,
  "category" text NOT NULL DEFAULT 'event',
  "all_day" boolean NOT NULL DEFAULT false,
  "starts_at" timestamp with time zone,
  "ends_at" timestamp with time zone,
  "start_date" date,
  "end_date" date,
  "location" text,
  "notes" text,
  "rrule" text,
  "exdates" date[] NOT NULL DEFAULT '{}'::date[],
  "remind_minutes" integer,
  "created_by_user_id" text REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "family_events_category_chk" CHECK ("category" IN ('medical', 'school', 'visit', 'event', 'other')),
  CONSTRAINT "family_events_when_chk" CHECK (
    ("all_day" AND "start_date" IS NOT NULL AND "end_date" IS NOT NULL AND "end_date" >= "start_date"
      AND "starts_at" IS NULL AND "ends_at" IS NULL)
    OR (NOT "all_day" AND "starts_at" IS NOT NULL AND "ends_at" IS NOT NULL AND "ends_at" >= "starts_at"
      AND "start_date" IS NULL AND "end_date" IS NULL)
  ),
  CONSTRAINT "family_events_remind_chk" CHECK ("remind_minutes" IS NULL OR "remind_minutes" IN (15, 60, 1440))
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "family_events_household_idx" ON "family_events" ("household_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "family_event_members" (
  "event_id" text NOT NULL REFERENCES "family_events"("id") ON DELETE CASCADE,
  "member_id" text NOT NULL REFERENCES "family_members"("id") ON DELETE CASCADE,
  PRIMARY KEY ("event_id", "member_id")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "family_event_members_member_idx" ON "family_event_members" ("member_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "family_calendars" (
  "id" text PRIMARY KEY NOT NULL,
  "household_id" text NOT NULL REFERENCES "households"("id") ON DELETE CASCADE,
  "kind" text NOT NULL DEFAULT 'calendar',
  "name" text NOT NULL,
  "url_enc" text NOT NULL,
  "url_host" text NOT NULL,
  "color" text NOT NULL,
  "member_id" text REFERENCES "family_members"("id") ON DELETE SET NULL,
  "preset" text,
  "enabled" boolean NOT NULL DEFAULT true,
  "last_success_at" timestamp with time zone,
  "last_error" text,
  "last_error_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "family_calendars_kind_chk" CHECK ("kind" IN ('calendar', 'football'))
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "family_calendars_household_idx" ON "family_calendars" ("household_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "kiosk_devices" (
  "id" text PRIMARY KEY NOT NULL,
  "household_id" text NOT NULL REFERENCES "households"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "locale" text NOT NULL DEFAULT 'es',
  "token_hash" text NOT NULL,
  "created_by_user_id" text REFERENCES "users"("id") ON DELETE SET NULL,
  "last_seen_at" timestamp with time zone,
  "revoked_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "kiosk_devices_locale_chk" CHECK ("locale" IN ('es', 'en', 'fr'))
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "kiosk_devices_token_hash_uniq" ON "kiosk_devices" ("token_hash");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "kiosk_devices_household_idx" ON "kiosk_devices" ("household_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "family_tasks" (
  "id" text PRIMARY KEY NOT NULL,
  "household_id" text NOT NULL REFERENCES "households"("id") ON DELETE CASCADE,
  "title" text NOT NULL,
  "emoji" text,
  "member_id" text REFERENCES "family_members"("id") ON DELETE SET NULL,
  "schedule" text NOT NULL DEFAULT 'once',
  "weekdays" smallint[] NOT NULL DEFAULT '{}'::smallint[],
  "due_date" date,
  "created_by_user_id" text REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "family_tasks_schedule_chk" CHECK ("schedule" IN ('once', 'daily', 'weekly')),
  CONSTRAINT "family_tasks_weekdays_chk" CHECK ("schedule" <> 'weekly' OR cardinality("weekdays") > 0)
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "family_tasks_household_idx" ON "family_tasks" ("household_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "family_task_completions" (
  "task_id" text NOT NULL REFERENCES "family_tasks"("id") ON DELETE CASCADE,
  "day" date NOT NULL,
  "completed_at" timestamp with time zone NOT NULL DEFAULT now(),
  "by_user_id" text REFERENCES "users"("id") ON DELETE SET NULL,
  "by_kiosk_id" text REFERENCES "kiosk_devices"("id") ON DELETE SET NULL,
  PRIMARY KEY ("task_id", "day")
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "family_notes" (
  "id" text PRIMARY KEY NOT NULL,
  "household_id" text NOT NULL REFERENCES "households"("id") ON DELETE CASCADE,
  "body" text NOT NULL,
  "color" text NOT NULL DEFAULT 'yellow',
  "pinned" boolean NOT NULL DEFAULT false,
  "author_user_id" text REFERENCES "users"("id") ON DELETE SET NULL,
  "author_kiosk_id" text REFERENCES "kiosk_devices"("id") ON DELETE SET NULL,
  "author_name" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "family_notes_body_chk" CHECK (char_length("body") BETWEEN 1 AND 280)
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "family_notes_household_idx" ON "family_notes" ("household_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "family_push_log" (
  "household_id" text NOT NULL REFERENCES "households"("id") ON DELETE CASCADE,
  "key" text NOT NULL,
  "sent_at" timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY ("household_id", "key")
);
