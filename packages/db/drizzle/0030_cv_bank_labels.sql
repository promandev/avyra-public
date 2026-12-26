-- Etiqueta major.minor.patch de cada versión del banco del currículum. El entero sigue mandando.
ALTER TABLE "cv_bank_versions" ADD COLUMN IF NOT EXISTS "label" text;--> statement-breakpoint
UPDATE "cv_bank_versions" SET "label" = '1.' || ("version" - 1) || '.0' WHERE "label" IS NULL;
