-- Datos clave de cada oferta (facts) y, si no se pudieron sacar, el motivo.
ALTER TABLE "cv_postings" ADD COLUMN IF NOT EXISTS "facts" jsonb;--> statement-breakpoint
ALTER TABLE "cv_postings" ADD COLUMN IF NOT EXISTS "facts_error" text;
