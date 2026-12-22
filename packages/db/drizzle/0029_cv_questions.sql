-- Preguntas del proceso de selección sobre una oferta de la sección Currículum.
CREATE TABLE IF NOT EXISTS "cv_questions" (
  "id" text PRIMARY KEY NOT NULL,
  "posting_id" text NOT NULL REFERENCES "cv_postings"("id") ON DELETE CASCADE,
  "question" text NOT NULL,
  "status" text NOT NULL DEFAULT 'queued',
  "answer" text,
  "notes" jsonb,
  "error_code" text,
  "error_detail" text,
  "bank_version" integer,
  "queued_at" timestamp with time zone NOT NULL DEFAULT now(),
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "cv_questions_status_chk" CHECK ("status" IN ('queued', 'answering', 'ready', 'failed'))
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cv_questions_posting_idx" ON "cv_questions" ("posting_id", "created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cv_questions_status_idx" ON "cv_questions" ("status", "queued_at");
