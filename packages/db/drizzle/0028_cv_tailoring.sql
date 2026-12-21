-- Sección Currículum: banco de experiencia versionado, ofertas, ficheros y tokens del kit local.
CREATE TABLE IF NOT EXISTS "cv_bank_versions" (
  "id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "version" integer NOT NULL,
  "raw" text NOT NULL,
  "content" jsonb NOT NULL,
  "hash" text NOT NULL,
  "source" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "cv_bank_versions_source_chk" CHECK ("source" IN ('app', 'pc', 'import'))
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "cv_bank_versions_user_version_uniq" ON "cv_bank_versions" ("user_id", "version");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cv_postings" (
  "id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "slug" text NOT NULL,
  "kind" text NOT NULL DEFAULT 'posting',
  "source" text NOT NULL DEFAULT 'app',
  "title" text,
  "company" text,
  "location" text,
  "url" text,
  "posting_text" text,
  "lang_choice" text NOT NULL DEFAULT 'auto',
  "lang" text,
  "status" text NOT NULL DEFAULT 'queued',
  "error_code" text,
  "error_detail" text,
  "selection" jsonb,
  "headline_base" text,
  "summary_base" text,
  "bank_version" integer,
  "approach" text,
  "gaps" jsonb,
  "editorial_warnings" jsonb,
  "letter_requested" boolean NOT NULL DEFAULT false,
  "letter_text" text,
  "queued_at" timestamp with time zone NOT NULL DEFAULT now(),
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "cv_postings_kind_chk" CHECK ("kind" IN ('posting', 'general')),
  CONSTRAINT "cv_postings_source_chk" CHECK ("source" IN ('app', 'bookmarklet', 'import')),
  CONSTRAINT "cv_postings_lang_choice_chk" CHECK ("lang_choice" IN ('auto', 'en', 'es')),
  CONSTRAINT "cv_postings_status_chk" CHECK ("status" IN ('queued', 'selecting', 'rendering', 'ready', 'failed'))
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "cv_postings_user_slug_uniq" ON "cv_postings" ("user_id", "slug");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cv_postings_user_created_idx" ON "cv_postings" ("user_id", "created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cv_postings_status_idx" ON "cv_postings" ("status", "queued_at");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cv_files" (
  "id" text PRIMARY KEY NOT NULL,
  "posting_id" text NOT NULL REFERENCES "cv_postings"("id") ON DELETE CASCADE,
  "kind" text NOT NULL,
  "file_name" text NOT NULL,
  "mime" text NOT NULL,
  "bytes" bytea NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "cv_files_kind_chk" CHECK ("kind" IN ('cv_pdf', 'cv_tex', 'letter_pdf', 'letter_tex', 'attachment'))
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cv_files_posting_idx" ON "cv_files" ("posting_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "cv_api_tokens" (
  "id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "token_hash" text NOT NULL,
  "last_used_at" timestamp with time zone,
  "revoked_at" timestamp with time zone,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "cv_api_tokens_token_hash_uniq" ON "cv_api_tokens" ("token_hash");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cv_api_tokens_user_idx" ON "cv_api_tokens" ("user_id");
