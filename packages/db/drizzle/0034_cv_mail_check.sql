-- Revisión diaria del correo de la sección Currículum: el buzón conectado y los mensajes ya examinados.
CREATE TABLE IF NOT EXISTS "cv_mail_account" (
  "user_id" text PRIMARY KEY NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "address" text NOT NULL,
  "password_enc" text NOT NULL,
  "last_checked_at" timestamp with time zone,
  "last_attempt_at" timestamp with time zone,
  "failing_since" timestamp with time zone,
  "last_error" text,
  "notified_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cv_mail_messages" (
  "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "message_hash" text NOT NULL,
  "thread_hash" text,
  "posting_id" text REFERENCES "cv_postings"("id") ON DELETE SET NULL,
  "outcome" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "cv_mail_messages_pk" PRIMARY KEY ("user_id", "message_hash"),
  CONSTRAINT "cv_mail_messages_outcome_chk" CHECK ("outcome" IN ('recorded', 'doubtful', 'ignored'))
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cv_mail_messages_created_idx" ON "cv_mail_messages" ("created_at");--> statement-breakpoint
ALTER TABLE "cv_application_events" ADD COLUMN IF NOT EXISTS "source" text NOT NULL DEFAULT 'manual';
