/**
 * Next.js instrumentation hook — runs once on server startup (Node.js runtime only).
 * Applies any pending Drizzle migrations so production never needs a manual step.
 *
 * Uses `postgres` and `drizzle-orm` directly (not @pradomotica/db) so that the
 * dynamic imports resolve from node_modules in the standalone output.
 * Both packages are listed in `serverExternalPackages` in next.config.ts so that
 * Next.js/nft includes them in the standalone build instead of bundling them.
 *
 * node:fs and node:path are also dynamic (inside the function, after the runtime
 * check) to prevent Next.js from trying to bundle them for the Edge Runtime.
 */

export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;

  const { existsSync } = await import('node:fs');
  const { default: path } = await import('node:path');

  const candidate1 = path.join(process.cwd(), 'packages/db/drizzle');
  const candidate2 = path.join(process.cwd(), '../../packages/db/drizzle');
  const migrationsFolder = existsSync(candidate1) ? candidate1 : candidate2;

  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('[db] DATABASE_URL not set — skipping migrations');
    return;
  }

  try {
    const { default: postgres } = await import('postgres');
    const { drizzle } = await import('drizzle-orm/postgres-js');
    const { migrate } = await import('drizzle-orm/postgres-js/migrator');

    const sql = postgres(url, { max: 1, idle_timeout: 5, connect_timeout: 15 });
    const db = drizzle(sql);

    console.log(`[db] Running migrations from: ${migrationsFolder}`);
    await migrate(db, { migrationsFolder });
    console.log('[db] Migrations applied successfully');

    await sql.end();
  } catch (err: unknown) {
    // If Drizzle migrator fails (e.g. hash mismatch on modified files), ensure
    // critical schema exists via raw SQL so the app can still function.
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[db] Migration error:', msg);

    try {
      const { default: postgres } = await import('postgres');
      const sql = postgres(url, { max: 1, idle_timeout: 5, connect_timeout: 15 });

      console.log('[db] Applying schema fallback (ensure tables/columns exist)...');
      await sql.unsafe(`
        ALTER TABLE "thermostats" ADD COLUMN IF NOT EXISTS "temperature_scale" real DEFAULT 1 NOT NULL;

        CREATE TABLE IF NOT EXISTS "thermostat_schedules" (
          "id" text PRIMARY KEY NOT NULL,
          "device_id" text NOT NULL REFERENCES "devices"("id") ON DELETE CASCADE,
          "days_of_week" integer[] NOT NULL DEFAULT '{}',
          "start_time" text NOT NULL,
          "temperature" real,
          "hvac_mode" text NOT NULL DEFAULT 'heat',
          "ha_automation_id" text,
          "enabled" boolean NOT NULL DEFAULT true,
          "created_at" timestamp with time zone NOT NULL DEFAULT now()
        );

        CREATE INDEX IF NOT EXISTS "thermostat_schedules_device_idx"
          ON "thermostat_schedules" ("device_id");

        -- Programación de la calefacción (0008 y 0009). La tabla de la Raspberry
        -- se creó con la 0007 y el CREATE de arriba se la salta, así que seguía
        -- con "day_of_week": la sección Programación fallaba entera con
        -- "column days_of_week does not exist". Se pasa al esquema actual aquí.
        ALTER TABLE "thermostat_schedules" ADD COLUMN IF NOT EXISTS "hvac_mode" text NOT NULL DEFAULT 'heat';
        ALTER TABLE "thermostat_schedules" ALTER COLUMN "temperature" DROP NOT NULL;
        ALTER TABLE "thermostat_schedules" ADD COLUMN IF NOT EXISTS "days_of_week" integer[];
        DO $$
        BEGIN
          IF EXISTS (
            SELECT 1 FROM information_schema.columns
            WHERE table_name = 'thermostat_schedules' AND column_name = 'day_of_week'
          ) THEN
            UPDATE "thermostat_schedules" SET "days_of_week" = ARRAY["day_of_week"]
              WHERE "days_of_week" IS NULL;
            ALTER TABLE "thermostat_schedules" DROP COLUMN "day_of_week";
          END IF;
        END $$;
        UPDATE "thermostat_schedules" SET "days_of_week" = '{}' WHERE "days_of_week" IS NULL;
        ALTER TABLE "thermostat_schedules" ALTER COLUMN "days_of_week" SET NOT NULL;

        ALTER TABLE "camera_motion_events" ADD COLUMN IF NOT EXISTS "clip_url" text NOT NULL DEFAULT '';

        -- Crítica: push_enabled está en el esquema de Drizzle, así que TODA
        -- consulta a la tabla users la pide, incluida la de inicio de sesión.
        -- Si la migración 0012 no llega a aplicarse, no falla sólo el push:
        -- cae la aplicación entera con "column push_enabled does not exist".
        ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "push_enabled" boolean NOT NULL DEFAULT true;

        CREATE TABLE IF NOT EXISTS "streaming_miner_snapshot" (
          "id" text PRIMARY KEY NOT NULL,
          "target_games" jsonb NOT NULL DEFAULT '[]'::jsonb,
          "preferred_channel_id" integer,
          "preferred_channel_name" text,
          "auto_enabled" boolean NOT NULL DEFAULT false,
          "session_key" text,
          "session_started_at" timestamp with time zone,
          "join_after_min" integer,
          "leave_after_min" integer,
          "joined_at" timestamp with time zone,
          "finished_at" timestamp with time zone,
          "last_tick_at" timestamp with time zone,
          "last_tick_note" text,
          "updated_at" timestamp with time zone NOT NULL DEFAULT now()
        );

        -- Robot aspirador (0013). ADD VALUE puede ir en una transacción desde
        -- Postgres 12 siempre que el valor nuevo no se use en ella.
        ALTER TYPE "device_type" ADD VALUE IF NOT EXISTS 'vacuum';

        CREATE TABLE IF NOT EXISTS "vacuums" (
          "device_id" text PRIMARY KEY NOT NULL REFERENCES "devices"("id") ON DELETE CASCADE,
          "model" text,
          "water_tank_entity_id" text,
          "battery_entity_id" text
        );

        CREATE TABLE IF NOT EXISTS "vacuum_schedules" (
          "id" text PRIMARY KEY NOT NULL,
          "device_id" text NOT NULL REFERENCES "devices"("id") ON DELETE CASCADE,
          "days_of_week" integer[] NOT NULL,
          "start_time" text NOT NULL,
          "end_time" text,
          "clean_mode" text NOT NULL DEFAULT 'auto',
          "ha_automation_id" text,
          "enabled" boolean NOT NULL DEFAULT true,
          "created_at" timestamp with time zone NOT NULL DEFAULT now()
        );

        -- Registro de limpiezas (0014). Crítico: la página del aspirador
        -- consulta las dos columnas nuevas de vacuums en cada carga.
        ALTER TABLE "vacuums" ADD COLUMN IF NOT EXISTS "clean_time_entity_id" text;
        ALTER TABLE "vacuums" ADD COLUMN IF NOT EXISTS "clean_area_entity_id" text;

        CREATE TABLE IF NOT EXISTS "vacuum_sessions" (
          "id" text PRIMARY KEY NOT NULL,
          "device_id" text NOT NULL REFERENCES "devices"("id") ON DELETE CASCADE,
          "started_at" timestamp with time zone NOT NULL,
          "last_active_at" timestamp with time zone NOT NULL,
          "ended_at" timestamp with time zone,
          "battery_start" integer,
          "battery_end" integer,
          "clean_minutes" integer,
          "area_start" real,
          "clean_area" real,
          "end_state" text
        );

        CREATE INDEX IF NOT EXISTS "vacuum_sessions_device_idx"
          ON "vacuum_sessions" ("device_id", "started_at");

        -- Visor propio del canal seguido (0015). Crítico: el panel de Streaming
        -- lee estas columnas en cada carga.
        ALTER TABLE "streaming_miner_snapshot" ADD COLUMN IF NOT EXISTS "viewer_on" boolean NOT NULL DEFAULT false;
        ALTER TABLE "streaming_miner_snapshot" ADD COLUMN IF NOT EXISTS "viewer_device_id" text;
        ALTER TABLE "streaming_miner_snapshot" ADD COLUMN IF NOT EXISTS "viewer_user_id" text;
        ALTER TABLE "streaming_miner_snapshot" ADD COLUMN IF NOT EXISTS "viewer_session_key" text;
        ALTER TABLE "streaming_miner_snapshot" ADD COLUMN IF NOT EXISTS "viewer_minutes" integer NOT NULL DEFAULT 0;
        ALTER TABLE "streaming_miner_snapshot" ADD COLUMN IF NOT EXISTS "viewer_last_at" timestamp with time zone;
        ALTER TABLE "streaming_miner_snapshot" ADD COLUMN IF NOT EXISTS "viewer_last_note" text;

        -- Rotación de juegos y lista de seguidos (0027). Crítico: el panel de
        -- Streaming lee estas columnas en cada carga.
        ALTER TABLE "streaming_miner_snapshot" ADD COLUMN IF NOT EXISTS "drops_on" boolean;
        ALTER TABLE "streaming_miner_snapshot" ADD COLUMN IF NOT EXISTS "included_games" jsonb NOT NULL DEFAULT '[]'::jsonb;
        ALTER TABLE "streaming_miner_snapshot" ADD COLUMN IF NOT EXISTS "forced_game" text;
        ALTER TABLE "streaming_miner_snapshot" ADD COLUMN IF NOT EXISTS "followed_channels" jsonb;
        ALTER TABLE "streaming_miner_snapshot" ADD COLUMN IF NOT EXISTS "follow_sessions" jsonb NOT NULL DEFAULT '{}'::jsonb;
        ALTER TABLE "streaming_miner_snapshot" ADD COLUMN IF NOT EXISTS "idle_ticks" integer NOT NULL DEFAULT 0;

        -- Aviso por categoría (0016). Igual de crítico que push_enabled: están
        -- en el esquema de Drizzle, así que cualquier consulta a users las pide
        -- y sin ellas no se puede ni iniciar sesión.
        ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "push_cameras" boolean NOT NULL DEFAULT true;
        ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "push_lights" boolean NOT NULL DEFAULT true;
        ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "push_vacuum" boolean NOT NULL DEFAULT true;
        ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "push_heating" boolean NOT NULL DEFAULT true;
        ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "push_ac" boolean NOT NULL DEFAULT true;
        ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "push_printer" boolean NOT NULL DEFAULT true;

        -- Registro de fallos de cámara (0017). No crítico: si falta, las
        -- escrituras del log fallan en silencio, pero así el panel funciona.
        CREATE TABLE IF NOT EXISTS "camera_diag_log" (
          "id" text PRIMARY KEY NOT NULL,
          "device_id" text NOT NULL REFERENCES "devices"("id") ON DELETE CASCADE,
          "occurred_at" timestamp with time zone NOT NULL DEFAULT now(),
          "source" text NOT NULL,
          "level" text NOT NULL,
          "stage" text NOT NULL,
          "http_status" integer,
          "message" text NOT NULL,
          "network" text,
          "user_id" text REFERENCES "users"("id") ON DELETE SET NULL,
          "detail" jsonb
        );
        CREATE INDEX IF NOT EXISTS "camera_diag_log_device_idx"
          ON "camera_diag_log" ("device_id", "occurred_at");
        CREATE INDEX IF NOT EXISTS "camera_diag_log_time_idx"
          ON "camera_diag_log" ("occurred_at");

        -- Orden de las listas de Alexa (0018). No crítico: sólo lo consulta la
        -- sección Compra, que sin la tabla usa el orden por defecto.
        CREATE TABLE IF NOT EXISTS "shopping_list_prefs" (
          "household_id" text PRIMARY KEY NOT NULL REFERENCES "households"("id") ON DELETE CASCADE,
          "list_order" jsonb NOT NULL DEFAULT '[]'::jsonb,
          "updated_at" timestamp with time zone NOT NULL DEFAULT now()
        );

        -- Sección Finanzas (0019). No crítico: sólo la consultan sus rutas.
        CREATE TABLE IF NOT EXISTS "finance_debts" (
          "id" text PRIMARY KEY NOT NULL,
          "owner_user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
          "name" text NOT NULL,
          "lender" text,
          "kind" text NOT NULL DEFAULT 'loan',
          "balance_cents" bigint,
          "balance_as_of" date NOT NULL,
          "monthly_payment_cents" bigint NOT NULL,
          "payment_day" integer,
          "annual_rate" real,
          "end_date" date,
          "rate_review_date" date,
          "match_text" text,
          "match_amount_cents" bigint,
          "notes" text,
          "created_at" timestamp with time zone NOT NULL DEFAULT now(),
          "updated_at" timestamp with time zone NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS "finance_debts_owner_idx" ON "finance_debts" ("owner_user_id");
        CREATE TABLE IF NOT EXISTS "finance_recurring" (
          "id" text PRIMARY KEY NOT NULL,
          "owner_user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
          "name" text NOT NULL,
          "amount_cents" bigint NOT NULL,
          "day_of_month" integer,
          "match_text" text,
          "match_amount_cents" bigint,
          "active" boolean NOT NULL DEFAULT true,
          "created_at" timestamp with time zone NOT NULL DEFAULT now(),
          "updated_at" timestamp with time zone NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS "finance_recurring_owner_idx" ON "finance_recurring" ("owner_user_id");
        CREATE TABLE IF NOT EXISTS "finance_imports" (
          "id" text PRIMARY KEY NOT NULL,
          "owner_user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
          "account" text NOT NULL,
          "rows_total" integer NOT NULL,
          "rows_new" integer NOT NULL,
          "rows_updated" integer NOT NULL,
          "date_from" date,
          "date_to" date,
          "created_at" timestamp with time zone NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS "finance_imports_owner_idx" ON "finance_imports" ("owner_user_id", "created_at");
        CREATE TABLE IF NOT EXISTS "finance_transactions" (
          "id" text PRIMARY KEY NOT NULL,
          "owner_user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
          "account" text NOT NULL,
          "value_date" date NOT NULL,
          "amount_cents" bigint NOT NULL,
          "balance_cents" bigint,
          "category" text,
          "subcategory" text,
          "description_enc" text NOT NULL,
          "comment_enc" text,
          "dedupe_key" text NOT NULL,
          "import_id" text REFERENCES "finance_imports"("id") ON DELETE SET NULL,
          "created_at" timestamp with time zone NOT NULL DEFAULT now()
        );
        CREATE UNIQUE INDEX IF NOT EXISTS "finance_transactions_dedupe_uniq"
          ON "finance_transactions" ("owner_user_id", "dedupe_key");
        CREATE INDEX IF NOT EXISTS "finance_transactions_owner_date_idx"
          ON "finance_transactions" ("owner_user_id", "value_date");
        CREATE INDEX IF NOT EXISTS "finance_transactions_import_idx"
          ON "finance_transactions" ("import_id");

        -- Avisos por dispositivo (0020). No crítico: sin la tabla, el envío
        -- cae al valor por defecto de cada categoría.
        CREATE TABLE IF NOT EXISTS "device_push_prefs" (
          "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
          "device_id" text NOT NULL REFERENCES "devices"("id") ON DELETE CASCADE,
          "enabled" boolean NOT NULL,
          "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
          PRIMARY KEY ("user_id", "device_id")
        );

        -- Arenero (0021). push_litter es crítico como el resto de push_*: está
        -- en el esquema de users y sin ella no se puede ni iniciar sesión.
        ALTER TYPE "device_type" ADD VALUE IF NOT EXISTS 'litter_box';
        ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "push_litter" boolean NOT NULL DEFAULT true;

        CREATE TABLE IF NOT EXISTS "litter_boxes" (
          "device_id" text PRIMARY KEY NOT NULL REFERENCES "devices"("id") ON DELETE CASCADE,
          "model" text,
          "clean_entity_id" text,
          "empty_entity_id" text,
          "reset_entity_id" text,
          "auto_clean_entity_id" text,
          "clean_delay_entity_id" text,
          "weight_entity_id" text,
          "visits_entity_id" text,
          "duration_entity_id" text,
          "duration_mode" text NOT NULL DEFAULT 'daily_total',
          "fault_entity_ids" text[] NOT NULL DEFAULT '{}',
          "poop_min_seconds" integer NOT NULL DEFAULT 90,
          "history_cursor" timestamp with time zone,
          "last_summary_date" date,
          "alert_state" jsonb
        );

        CREATE TABLE IF NOT EXISTS "litter_cats" (
          "id" text PRIMARY KEY NOT NULL,
          "household_id" text NOT NULL REFERENCES "households"("id") ON DELETE CASCADE,
          "name" text NOT NULL,
          "reference_weight_kg" real NOT NULL,
          "created_at" timestamp with time zone NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS "litter_cats_household_idx" ON "litter_cats" ("household_id");

        CREATE TABLE IF NOT EXISTS "litter_visits" (
          "id" text PRIMARY KEY NOT NULL,
          "device_id" text NOT NULL REFERENCES "devices"("id") ON DELETE CASCADE,
          "occurred_at" timestamp with time zone NOT NULL,
          "weight_kg" real,
          "duration_s" integer,
          "cat_id" text REFERENCES "litter_cats"("id") ON DELETE SET NULL,
          "cat_manual" boolean NOT NULL DEFAULT false,
          "kind" text NOT NULL DEFAULT 'unknown',
          "kind_manual" boolean NOT NULL DEFAULT false
        );
        CREATE UNIQUE INDEX IF NOT EXISTS "litter_visits_device_time_uniq"
          ON "litter_visits" ("device_id", "occurred_at");

        -- Familia (0022). push_family es crítico como el resto de push_*: está en el
        -- esquema de users y sin ella no se puede ni iniciar sesión. Las demás tablas
        -- no lo son (sólo las consulta la sección Familia y el kiosco), y van en
        -- orden de dependencia: kiosk_devices antes que tareas hechas y notas.
        ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "push_family" boolean NOT NULL DEFAULT true;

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
        );

        CREATE INDEX IF NOT EXISTS "family_members_household_idx" ON "family_members" ("household_id");

        CREATE UNIQUE INDEX IF NOT EXISTS "family_members_household_user_uniq"
          ON "family_members" ("household_id", "user_id") WHERE "user_id" IS NOT NULL;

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
        );

        CREATE INDEX IF NOT EXISTS "family_events_household_idx" ON "family_events" ("household_id");

        CREATE TABLE IF NOT EXISTS "family_event_members" (
          "event_id" text NOT NULL REFERENCES "family_events"("id") ON DELETE CASCADE,
          "member_id" text NOT NULL REFERENCES "family_members"("id") ON DELETE CASCADE,
          PRIMARY KEY ("event_id", "member_id")
        );

        CREATE INDEX IF NOT EXISTS "family_event_members_member_idx" ON "family_event_members" ("member_id");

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
        );

        CREATE INDEX IF NOT EXISTS "family_calendars_household_idx" ON "family_calendars" ("household_id");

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
        );

        CREATE UNIQUE INDEX IF NOT EXISTS "kiosk_devices_token_hash_uniq" ON "kiosk_devices" ("token_hash");

        CREATE INDEX IF NOT EXISTS "kiosk_devices_household_idx" ON "kiosk_devices" ("household_id");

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
        );

        CREATE INDEX IF NOT EXISTS "family_tasks_household_idx" ON "family_tasks" ("household_id");

        CREATE TABLE IF NOT EXISTS "family_task_completions" (
          "task_id" text NOT NULL REFERENCES "family_tasks"("id") ON DELETE CASCADE,
          "day" date NOT NULL,
          "completed_at" timestamp with time zone NOT NULL DEFAULT now(),
          "by_user_id" text REFERENCES "users"("id") ON DELETE SET NULL,
          "by_kiosk_id" text REFERENCES "kiosk_devices"("id") ON DELETE SET NULL,
          PRIMARY KEY ("task_id", "day")
        );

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
        );

        CREATE INDEX IF NOT EXISTS "family_notes_household_idx" ON "family_notes" ("household_id");

        CREATE TABLE IF NOT EXISTS "family_push_log" (
          "household_id" text NOT NULL REFERENCES "households"("id") ON DELETE CASCADE,
          "key" text NOT NULL,
          "sent_at" timestamp with time zone NOT NULL DEFAULT now(),
          PRIMARY KEY ("household_id", "key")
        );

        -- Control remoto del kiosco (0023). No es crítica: sin ella sólo falla
        -- el panel de control de la pantalla.
        CREATE TABLE IF NOT EXISTS "kiosk_device_control" (
          "device_id" text PRIMARY KEY NOT NULL REFERENCES "kiosk_devices"("id") ON DELETE CASCADE,
          "settings" jsonb,
          "status" jsonb,
          "status_at" timestamp with time zone,
          "updated_by_user_id" text REFERENCES "users"("id") ON DELETE SET NULL,
          "updated_at" timestamp with time zone NOT NULL DEFAULT now()
        );

        -- Retos (0024). No es crítica: sin ellas sólo fallan los retos de la sección
        -- Familia y del kiosco.
        CREATE TABLE IF NOT EXISTS "family_challenges" (
          "id" text PRIMARY KEY NOT NULL,
          "household_id" text NOT NULL REFERENCES "households"("id") ON DELETE CASCADE,
          "member_id" text NOT NULL REFERENCES "family_members"("id") ON DELETE CASCADE,
          "title" text NOT NULL,
          "emoji" text,
          "weekdays" smallint[] NOT NULL,
          "sort_order" integer NOT NULL DEFAULT 0,
          "created_by_user_id" text REFERENCES "users"("id") ON DELETE SET NULL,
          "created_at" timestamp with time zone NOT NULL DEFAULT now(),
          "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
          CONSTRAINT "family_challenges_title_chk" CHECK (char_length("title") BETWEEN 1 AND 60),
          CONSTRAINT "family_challenges_weekdays_chk" CHECK (cardinality("weekdays") > 0)
        );
        CREATE INDEX IF NOT EXISTS "family_challenges_household_idx" ON "family_challenges" ("household_id");
        CREATE TABLE IF NOT EXISTS "family_challenge_marks" (
          "challenge_id" text NOT NULL REFERENCES "family_challenges"("id") ON DELETE CASCADE,
          "day" date NOT NULL,
          "level" text NOT NULL,
          "marked_at" timestamp with time zone NOT NULL DEFAULT now(),
          "by_user_id" text REFERENCES "users"("id") ON DELETE SET NULL,
          "by_kiosk_id" text REFERENCES "kiosk_devices"("id") ON DELETE SET NULL,
          PRIMARY KEY ("challenge_id", "day"),
          CONSTRAINT "family_challenge_marks_level_chk" CHECK ("level" IN ('green', 'orange', 'red'))
        );
        CREATE TABLE IF NOT EXISTS "family_rewards" (
          "member_id" text PRIMARY KEY NOT NULL REFERENCES "family_members"("id") ON DELETE CASCADE,
          "household_id" text NOT NULL REFERENCES "households"("id") ON DELETE CASCADE,
          "goal" integer NOT NULL,
          "prize" text NOT NULL DEFAULT '',
          "updated_at" timestamp with time zone NOT NULL DEFAULT now(),
          CONSTRAINT "family_rewards_goal_chk" CHECK ("goal" BETWEEN 1 AND 200),
          CONSTRAINT "family_rewards_prize_chk" CHECK (char_length("prize") <= 80)
        );
        CREATE INDEX IF NOT EXISTS "family_rewards_household_idx" ON "family_rewards" ("household_id");

        -- Añadir desde la pantalla (0025). No es crítica: sin ella sólo falla la
        -- sección Familia y el kiosco al leer eventos y tareas.
        ALTER TABLE "family_events" ADD COLUMN IF NOT EXISTS "created_by_kiosk_id" text REFERENCES "kiosk_devices"("id") ON DELETE SET NULL;
        ALTER TABLE "family_tasks" ADD COLUMN IF NOT EXISTS "created_by_kiosk_id" text REFERENCES "kiosk_devices"("id") ON DELETE SET NULL;

        -- Acceso por secciones (0026). Crítica: está en el esquema de
        -- household_members, que se lee en cada página y acción del panel.
        ALTER TABLE "household_members" ADD COLUMN IF NOT EXISTS "denied_sections" text[] NOT NULL DEFAULT '{}'::text[];

        -- Sección Currículum (0028). No es crítica: sin ella sólo falla esa sección.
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
        );
        CREATE UNIQUE INDEX IF NOT EXISTS "cv_bank_versions_user_version_uniq" ON "cv_bank_versions" ("user_id", "version");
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
        );
        CREATE UNIQUE INDEX IF NOT EXISTS "cv_postings_user_slug_uniq" ON "cv_postings" ("user_id", "slug");
        CREATE INDEX IF NOT EXISTS "cv_postings_user_created_idx" ON "cv_postings" ("user_id", "created_at");
        CREATE INDEX IF NOT EXISTS "cv_postings_status_idx" ON "cv_postings" ("status", "queued_at");
        CREATE TABLE IF NOT EXISTS "cv_files" (
          "id" text PRIMARY KEY NOT NULL,
          "posting_id" text NOT NULL REFERENCES "cv_postings"("id") ON DELETE CASCADE,
          "kind" text NOT NULL,
          "file_name" text NOT NULL,
          "mime" text NOT NULL,
          "bytes" bytea NOT NULL,
          "created_at" timestamp with time zone NOT NULL DEFAULT now(),
          CONSTRAINT "cv_files_kind_chk" CHECK ("kind" IN ('cv_pdf', 'cv_tex', 'letter_pdf', 'letter_tex', 'attachment'))
        );
        CREATE INDEX IF NOT EXISTS "cv_files_posting_idx" ON "cv_files" ("posting_id");
        CREATE TABLE IF NOT EXISTS "cv_api_tokens" (
          "id" text PRIMARY KEY NOT NULL,
          "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
          "name" text NOT NULL,
          "token_hash" text NOT NULL,
          "last_used_at" timestamp with time zone,
          "revoked_at" timestamp with time zone,
          "created_at" timestamp with time zone NOT NULL DEFAULT now()
        );
        CREATE UNIQUE INDEX IF NOT EXISTS "cv_api_tokens_token_hash_uniq" ON "cv_api_tokens" ("token_hash");
        CREATE INDEX IF NOT EXISTS "cv_api_tokens_user_idx" ON "cv_api_tokens" ("user_id");

        -- Preguntas sobre una oferta (0029). No es crítica: sólo la usa esa sección.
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
        );
        CREATE INDEX IF NOT EXISTS "cv_questions_posting_idx" ON "cv_questions" ("posting_id", "created_at");
        CREATE INDEX IF NOT EXISTS "cv_questions_status_idx" ON "cv_questions" ("status", "queued_at");

        -- Etiquetas de las versiones del banco (0030). No es crítica: sólo la usa esa sección.
        ALTER TABLE "cv_bank_versions" ADD COLUMN IF NOT EXISTS "label" text;
        UPDATE "cv_bank_versions" SET "label" = '1.' || ("version" - 1) || '.0' WHERE "label" IS NULL;

        -- Seguimiento de las candidaturas (0032). No es crítica: sólo la usa esa sección.
        CREATE TABLE IF NOT EXISTS "cv_application_events" (
          "id" text PRIMARY KEY NOT NULL,
          "posting_id" text NOT NULL REFERENCES "cv_postings"("id") ON DELETE CASCADE,
          "status" text NOT NULL,
          "happened_on" date NOT NULL,
          "note" text,
          "created_at" timestamp with time zone NOT NULL DEFAULT now(),
          CONSTRAINT "cv_application_events_status_chk" CHECK ("status" IN ('sent', 'received', 'in_process', 'technical_test', 'offer', 'rejected', 'no_reply'))
        );
        CREATE INDEX IF NOT EXISTS "cv_application_events_posting_idx" ON "cv_application_events" ("posting_id", "happened_on", "created_at");

        -- Revisión del correo de las candidaturas (0034). source la lee todo el seguimiento.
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
        );
        CREATE TABLE IF NOT EXISTS "cv_mail_messages" (
          "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
          "message_hash" text NOT NULL,
          "thread_hash" text,
          "posting_id" text REFERENCES "cv_postings"("id") ON DELETE SET NULL,
          "outcome" text NOT NULL,
          "created_at" timestamp with time zone NOT NULL DEFAULT now(),
          CONSTRAINT "cv_mail_messages_pk" PRIMARY KEY ("user_id", "message_hash"),
          CONSTRAINT "cv_mail_messages_outcome_chk" CHECK ("outcome" IN ('recorded', 'doubtful', 'ignored'))
        );
        CREATE INDEX IF NOT EXISTS "cv_mail_messages_created_idx" ON "cv_mail_messages" ("created_at");
        ALTER TABLE "cv_application_events" ADD COLUMN IF NOT EXISTS "source" text NOT NULL DEFAULT 'manual';

        -- Datos clave de las ofertas (0035). Los lee todo lo que use cv_postings.
        ALTER TABLE "cv_postings" ADD COLUMN IF NOT EXISTS "facts" jsonb;
        ALTER TABLE "cv_postings" ADD COLUMN IF NOT EXISTS "facts_error" text;

        -- Modo «Fuera de casa» (0031). No es crítica: sin ella no se enseña en el menú.
        CREATE TABLE IF NOT EXISTS "away_mode" (
          "household_id" text PRIMARY KEY NOT NULL REFERENCES "households"("id") ON DELETE CASCADE,
          "status" text DEFAULT 'off' NOT NULL,
          "settings" jsonb,
          "snapshot" jsonb,
          "progress" jsonb,
          "activated_at" timestamp with time zone,
          "updated_by_user_id" text REFERENCES "users"("id") ON DELETE SET NULL,
          "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
          CONSTRAINT "away_mode_status_chk" CHECK ("status" IN ('off', 'on', 'restoring'))
        );

        -- Quién sale en los clips (0033). push_pets es crítica como el resto de
        -- push_*, y sin las de camera_motion_events no se guarda ningún movimiento.
        ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "push_pets" boolean NOT NULL DEFAULT false;
        ALTER TABLE "camera_motion_events" ADD COLUMN IF NOT EXISTS "recognition" text;
        ALTER TABLE "camera_motion_events" ADD COLUMN IF NOT EXISTS "has_person" boolean NOT NULL DEFAULT false;
        ALTER TABLE "camera_motion_events" ADD COLUMN IF NOT EXISTS "has_pet" boolean NOT NULL DEFAULT false;
        ALTER TABLE "camera_motion_events" ADD COLUMN IF NOT EXISTS "clip_ref" text;
        ALTER TABLE "camera_motion_events" ADD COLUMN IF NOT EXISTS "queued_at" timestamp with time zone;
        CREATE UNIQUE INDEX IF NOT EXISTS "camera_motion_events_clip_uniq" ON "camera_motion_events" ("device_id", "clip_ref");
        CREATE INDEX IF NOT EXISTS "camera_motion_events_pending_idx" ON "camera_motion_events" ("queued_at") WHERE "recognition" = 'pending';
      `);
      console.log('[db] Schema fallback applied');

      await sql.end();
    } catch (fallbackErr) {
      console.error('[db] Schema fallback also failed:', fallbackErr);
    }
  }

  startStreamingAutomation();
  startVacuumSessionTracker();
  startLitterTracker();
  startDeviceAlertTracker();
  startPrinterAlertTracker();
  startFamilyReminderTracker();
  startCvQueue();
  startCvMailCheck();
  startAwayMode();
  startClipRecognition();
  startCameraModeGuard();
  startOutageWatch();
}

/**
 * Clips de las cámaras por examinar. El webhook ya la pone en marcha; esto recoge
 * lo que quedó a medias tras un reinicio y cierra lo que pasa del plazo.
 */
function startClipRecognition() {
  const timer = setInterval(() => {
    void (async () => {
      try {
        if (process.env.NEXT_RUNTIME === 'nodejs') {
          const { runClipTick } = await import('@/lib/clip-recognition');
          await runClipTick();
        }
      } catch (err) {
        console.error('[clips] Tick failed:', err instanceof Error ? err.message : err);
      }
    })();
  }, 15 * 1000);

  timer.unref?.();

  // Aparte y sin solaparse: si las cámaras tardan en contestar, la cola sigue.
  let looking = false;
  setInterval(() => {
    if (looking) return;
    looking = true;
    void (async () => {
      try {
        if (process.env.NEXT_RUNTIME === 'nodejs') {
          const { rescueLostClips } = await import('@/lib/clip-recognition');
          await rescueLostClips();
        }
      } catch (err) {
        console.error('[clips] Lost clip check failed:', err instanceof Error ? err.message : err);
      } finally {
        looking = false;
      }
    })();
  }, 5 * 60 * 1000).unref?.();
  console.log('[clips] Clip recognition started');
}

/** Cada hora, y al poco de arrancar: que las cámaras sigan grabando con cualquier movimiento. */
function startCameraModeGuard() {
  const run = () => {
    void (async () => {
      try {
        if (process.env.NEXT_RUNTIME === 'nodejs') {
          const { checkCameraModes } = await import('@/lib/clip-recognition');
          await checkCameraModes();
        }
      } catch (err) {
        console.error('[cameras] Mode check failed:', err instanceof Error ? err.message : err);
      }
    })();
  };
  setTimeout(run, 2 * 60 * 1000).unref?.();
  setInterval(run, 60 * 60 * 1000).unref?.();
}

/**
 * Deja en el vigilante externo los avisos de caída ya firmados. La firma dura 12
 * horas, así que se renuevan cada 2; si falla, se reintenta a los 5 minutos.
 */
function startOutageWatch() {
  const run = async () => {
    let wait = 2 * 60 * 60 * 1000;
    try {
      if (process.env.NEXT_RUNTIME === 'nodejs') {
        const { renewOutageAlerts } = await import('@/lib/outage-watch');
        const result = await renewOutageAlerts();
        if (result === 'off') return;
        if (result === 'failed') wait = 5 * 60 * 1000;
      }
    } catch (err) {
      console.error('[outage] Renewal failed:', err instanceof Error ? err.message : err);
      wait = 5 * 60 * 1000;
    }
    setTimeout(run, wait).unref?.();
  };
  setTimeout(run, 60 * 1000).unref?.();
}

/**
 * Modo «Fuera de casa»: cada minuto corrige lo que no esté como se pidió. Con el
 * modo apagado no pregunta nada a Home Assistant ni a las cámaras.
 */
function startAwayMode() {
  const EVERY_MS = 60 * 1000;
  let running = false;

  const timer = setInterval(() => {
    if (running) return;
    running = true;
    void (async () => {
      try {
        // La guarda va pegada al import para que la compilación Edge lo descarte.
        if (process.env.NEXT_RUNTIME === 'nodejs') {
          const { runAwayModeTick } = await import('@/lib/away-mode');
          await runAwayModeTick();
        }
      } catch (err) {
        console.error('[away] Tick failed:', err instanceof Error ? err.message : err);
      } finally {
        running = false;
      }
    })();
  }, EVERY_MS);

  timer.unref?.();
  console.log('[away] Away mode upkeep started');
}

/**
 * Cola de la sección Currículum. Al arrancar marca como fallidos los trabajos
 * que un reinicio dejó a medias y procesa lo encolado. Cada petición que
 * encola ya despierta la cola; la vuelta de cada minuto es sólo una red por si
 * algún aviso se pierde, y no hace nada si no hay trabajos.
 */
function startCvQueue() {
  const EVERY_MS = 60 * 1000;

  void (async () => {
    try {
      const { cvRuntime } = await import('@/lib/cv/runtime');
      await cvRuntime().queue.start();
    } catch (err) {
      console.error('[cv] Queue start failed:', err instanceof Error ? err.message : err);
    }
  })();

  const timer = setInterval(() => {
    void (async () => {
      try {
        const { kickCvQueue } = await import('@/lib/cv/runtime');
        kickCvQueue();
      } catch (err) {
        console.error('[cv] Queue tick failed:', err instanceof Error ? err.message : err);
      }
    })();
  }, EVERY_MS);

  timer.unref?.();
}

/**
 * Revisión diaria del correo de las candidaturas. La hora, los reintentos y lo
 * que quedó pendiente tras un apagón se deciden con lo guardado en la base.
 */
function startCvMailCheck() {
  const timer = setInterval(() => {
    void (async () => {
      try {
        // La guarda va pegada al import para que la compilación Edge lo descarte.
        if (process.env.NEXT_RUNTIME === 'nodejs') {
          const { mailChecker } = await import('@/lib/cv/mail/runtime');
          await mailChecker().tick();
        }
      } catch (err) {
        console.error('[cv-mail] Tick failed:', err instanceof Error ? err.message : err);
      }
    })();
  }, 10 * 60 * 1000);

  timer.unref?.();
}

/**
 * Rotación de juegos del minero y seguimiento de canales, una vez por minuto.
 *
 * Va dentro del proceso y no en cron del anfitrión a propósito: cron obligaría
 * a exponer una ruta con un secreto compartido, y esa ruta manipula una cuenta
 * de Twitch. Aquí no hay superficie nueva que proteger. El minuto es también lo
 * que mantiene vivo el canal del visor, que caduca a los tres. Las pasadas no se
 * solapan.
 */
function startStreamingAutomation() {
  const EVERY_MS = 60 * 1000;
  let running = false;

  // `unref` evita que el temporizador mantenga vivo el proceso al apagarlo.
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    void (async () => {
      try {
        const { runAutomationTick } = await import('@/lib/streaming-automation');
        await runAutomationTick();
      } catch (err) {
        console.error('[streaming] Tick failed:', err instanceof Error ? err.message : err);
      } finally {
        running = false;
      }
    })();
  }, EVERY_MS);

  timer.unref?.();
  console.log('[streaming] Automation scheduler started');
}

/**
 * Registro de limpiezas del robot aspirador.
 *
 * Cada 30 s se lee el estado de cada robot y se abre o cierra su sesión. Es la
 * precisión con la que quedan anotados el inicio y el fin, y cuesta unas pocas
 * lecturas locales a Home Assistant por robot.
 */
function startVacuumSessionTracker() {
  const EVERY_MS = 30 * 1000;
  let running = false;

  const timer = setInterval(() => {
    // Si una pasada se alarga (HA lento), no se solapa con la siguiente: dos a
    // la vez podrían abrir la misma sesión dos veces.
    if (running) return;
    running = true;
    void (async () => {
      try {
        const { runVacuumSessionTick } = await import('@/lib/vacuum-sessions');
        const result = await runVacuumSessionTick();
        if (result.opened || result.closed) {
          console.log(`[vacuum] sessions opened=${result.opened} closed=${result.closed}`);
        }
      } catch (err) {
        console.error('[vacuum] Session tick failed:', err instanceof Error ? err.message : err);
      } finally {
        running = false;
      }
    })();
  }, EVERY_MS);

  timer.unref?.();
  console.log('[vacuum] Session tracker started');
}

/**
 * Arenero: visitas, avisos de fallo y el resumen diario de las 10:00.
 *
 * Las visitas salen del historial de HA, no de esta lectura, así que el ritmo
 * sólo decide cuánto tardan en aparecer, no si se pierde alguna.
 */
function startLitterTracker() {
  const EVERY_MS = 30 * 1000;
  let running = false;

  const timer = setInterval(() => {
    // Sin solape: dos pasadas a la vez podrían mandar el mismo aviso dos veces.
    if (running) return;
    running = true;
    void (async () => {
      try {
        const { runLitterTick } = await import('@/lib/litter-visits');
        const result = await runLitterTick();
        if (result.recorded) console.log(`[litter] visits recorded=${result.recorded}`);
      } catch (err) {
        console.error('[litter] Tick failed:', err instanceof Error ? err.message : err);
      } finally {
        running = false;
      }
    })();
  }, EVERY_MS);

  timer.unref?.();
  console.log('[litter] Tracker started');
}

/**
 * Avisos de luces y climatización.
 *
 * Home Assistant no empuja nada hacia aquí, así que el único modo de enterarse
 * de que un horario ha encendido la calefacción es mirarlo. Mismo ritmo que el
 * aspirador: medio minuto es suficiente para que el aviso llegue a tiempo y son
 * unas pocas lecturas locales por aparato.
 *
 * Lo que se manda desde la propia app queda silenciado por su server action, así
 * que esto sólo avisa de los cambios que vienen de fuera.
 */
function startDeviceAlertTracker() {
  const EVERY_MS = 30 * 1000;
  let running = false;

  const timer = setInterval(() => {
    // Sin solapes: dos pasadas a la vez compararían con la misma foto vieja y
    // mandarían el aviso dos veces.
    if (running) return;
    running = true;
    void (async () => {
      try {
        const { runDeviceAlertTick } = await import('@/lib/device-alerts');
        const { sent } = await runDeviceAlertTick();
        if (sent > 0) console.log(`[alerts] ${sent} device notification(s) sent`);
      } catch (err) {
        console.error('[alerts] Device tick failed:', err instanceof Error ? err.message : err);
      } finally {
        running = false;
      }
    })();
  }, EVERY_MS);

  timer.unref?.();
  console.log('[alerts] Device alert tracker started');
}

/**
 * Avisos de la impresora.
 *
 * Cada minuto, y sólo al CUPS interno: preguntar a la DeskJet directamente la
 * despertaría a todas horas para nada. Un trabajo tarda más de un minuto en
 * imprimirse, así que este ritmo no pierde ningún final.
 */
function startPrinterAlertTracker() {
  const EVERY_MS = 60 * 1000;
  let running = false;

  const timer = setInterval(() => {
    if (running) return;
    running = true;
    void (async () => {
      try {
        const { runPrinterAlertTick } = await import('@/lib/device-alerts');
        const { sent } = await runPrinterAlertTick();
        if (sent > 0) console.log(`[alerts] ${sent} printer notification(s) sent`);
      } catch (err) {
        // Con la impresora apagada o el CUPS caído esto falla cada minuto: se
        // registra en corto para no llenar el log de trazas.
        console.error('[alerts] Printer tick failed:', err instanceof Error ? err.message : err);
      } finally {
        running = false;
      }
    })();
  }, EVERY_MS);

  timer.unref?.();
  console.log('[alerts] Printer alert tracker started');
}

/**
 * Avisos de la agenda familiar.
 *
 * Cada minuto: refresca los calendarios externos caducados, manda a las 20:00 el
 * resumen de mañana y, antes de cada evento que lo pida, su recordatorio.
 */
function startFamilyReminderTracker() {
  const EVERY_MS = 60 * 1000;
  let running = false;

  const timer = setInterval(() => {
    if (running) return;
    running = true;
    void (async () => {
      try {
        // La guarda va pegada al import para que la compilación Edge lo descarte:
        // la descarga de calendarios usa módulos que sólo existen en Node.
        if (process.env.NEXT_RUNTIME === 'nodejs') {
          const { runFamilyReminderTick } = await import('@/lib/family-reminders');
          const { sent } = await runFamilyReminderTick();
          if (sent > 0) console.log(`[family] ${sent} agenda notification(s) sent`);
        }
      } catch (err) {
        console.error('[family] Reminder tick failed:', err instanceof Error ? err.message : err);
      } finally {
        running = false;
      }
    })();
  }, EVERY_MS);

  timer.unref?.();
  console.log('[family] Reminder tracker started');
}
