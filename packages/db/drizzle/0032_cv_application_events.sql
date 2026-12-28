-- Seguimiento de cada candidatura de la sección Currículum. El estado es el de la entrada más reciente.
CREATE TABLE IF NOT EXISTS "cv_application_events" (
  "id" text PRIMARY KEY NOT NULL,
  "posting_id" text NOT NULL REFERENCES "cv_postings"("id") ON DELETE CASCADE,
  "status" text NOT NULL,
  "happened_on" date NOT NULL,
  "note" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "cv_application_events_status_chk" CHECK ("status" IN ('sent', 'received', 'in_process', 'technical_test', 'offer', 'rejected', 'no_reply'))
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cv_application_events_posting_idx" ON "cv_application_events" ("posting_id", "happened_on", "created_at");
