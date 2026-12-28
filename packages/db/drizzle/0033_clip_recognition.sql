-- Quién sale en cada clip. En las filas anteriores «recognition» queda vacío: nadie las ha mirado.
ALTER TABLE "camera_motion_events" ADD COLUMN IF NOT EXISTS "recognition" text;--> statement-breakpoint
ALTER TABLE "camera_motion_events" ADD COLUMN IF NOT EXISTS "has_person" boolean NOT NULL DEFAULT false;--> statement-breakpoint
ALTER TABLE "camera_motion_events" ADD COLUMN IF NOT EXISTS "has_pet" boolean NOT NULL DEFAULT false;--> statement-breakpoint
ALTER TABLE "camera_motion_events" ADD COLUMN IF NOT EXISTS "clip_ref" text;--> statement-breakpoint
ALTER TABLE "camera_motion_events" ADD COLUMN IF NOT EXISTS "queued_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "camera_motion_events_clip_uniq" ON "camera_motion_events" ("device_id", "clip_ref");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "camera_motion_events_pending_idx" ON "camera_motion_events" ("queued_at") WHERE "recognition" = 'pending';--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "push_pets" boolean NOT NULL DEFAULT false;
