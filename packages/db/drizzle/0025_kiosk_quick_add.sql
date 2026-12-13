ALTER TABLE "family_events" ADD COLUMN IF NOT EXISTS "created_by_kiosk_id" text REFERENCES "kiosk_devices"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "family_tasks" ADD COLUMN IF NOT EXISTS "created_by_kiosk_id" text REFERENCES "kiosk_devices"("id") ON DELETE SET NULL;
