ALTER TABLE "household_members" ADD COLUMN IF NOT EXISTS "denied_sections" text[] DEFAULT '{}'::text[] NOT NULL;
