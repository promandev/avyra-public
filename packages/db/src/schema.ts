/**
 * Pradomotica — Postgres schema (Drizzle ORM).
 *
 * Convenciones:
 * - PKs UUID v7 (generadas en aplicación; columna `id text` para evitar
 *   acoplarnos a una extensión específica).
 * - Campos sensibles en columnas `*_enc` cifrados con AES-256-GCM en la app.
 * - Timestamps en UTC con `withTimezone: true`.
 */

import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  customType,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  smallint,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

// ---------- Enums --------------------------------------------------------

export const householdRoleEnum = pgEnum('household_role', ['owner', 'admin', 'viewer']);
export type HouseholdRole = (typeof householdRoleEnum.enumValues)[number];
export const deviceTypeEnum = pgEnum('device_type', [
  'camera',
  'light',
  'thermostat',
  'ac',
  'vacuum',
  'litter_box',
]);

// ---------- Auth ---------------------------------------------------------

export const users = pgTable(
  'users',
  {
    id: text('id').primaryKey(),
    email: text('email').notNull(),
    emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
    passwordHash: text('password_hash'),
    totpSecretEnc: text('totp_secret_enc'),
    totpEnabled: boolean('totp_enabled').notNull().default(false),
    isAdmin: boolean('is_admin').notNull().default(false),
    pushEnabled: boolean('push_enabled').notNull().default(true),
    /**
     * Aviso por categoría. El interruptor de arriba manda sobre todos: si está
     * apagado no sale nada, y estos sólo afinan qué llega cuando está encendido.
     */
    pushCameras: boolean('push_cameras').notNull().default(true),
    pushLights: boolean('push_lights').notNull().default(true),
    pushVacuum: boolean('push_vacuum').notNull().default(true),
    pushHeating: boolean('push_heating').notNull().default(true),
    pushAc: boolean('push_ac').notNull().default(true),
    pushPrinter: boolean('push_printer').notNull().default(true),
    pushLitter: boolean('push_litter').notNull().default(true),
    pushFamily: boolean('push_family').notNull().default(true),
    /** Mascotas vistas por las cámaras. Afina `pushCameras`, y viene apagado. */
    pushPets: boolean('push_pets').notNull().default(false),
    displayName: text('display_name'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('users_email_uniq').on(t.email)],
);

export const sessions = pgTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    ipHash: text('ip_hash'),
    userAgent: text('user_agent'),
  },
  (t) => [index('sessions_user_idx').on(t.userId)],
);

export const passkeys = pgTable(
  'passkeys',
  {
    credentialId: text('credential_id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    publicKey: text('public_key').notNull(),
    counter: bigint('counter', { mode: 'number' }).notNull().default(0),
    transports: jsonb('transports').$type<string[]>().notNull().default([]),
    deviceType: text('device_type'),
    backedUp: boolean('backed_up').notNull().default(false),
    nickname: text('nickname'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  },
  (t) => [index('passkeys_user_idx').on(t.userId)],
);

export const loginAttempts = pgTable(
  'login_attempts',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(), // email or ip
    success: boolean('success').notNull(),
    ipHash: text('ip_hash'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('login_attempts_identifier_idx').on(t.identifier, t.createdAt)],
);

export const oauthAccounts = pgTable(
  'oauth_accounts',
  {
    provider: text('provider').notNull(),
    providerAccountId: text('provider_account_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.provider, t.providerAccountId] }),
    index('oauth_accounts_user_idx').on(t.userId),
  ],
);

// ---------- Households / membership -------------------------------------

export const households = pgTable('households', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  address: text('address'),
  ownerId: text('owner_id')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const householdMembers = pgTable(
  'household_members',
  {
    householdId: text('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: householdRoleEnum('role').notNull(),
    invitedAt: timestamp('invited_at', { withTimezone: true }).notNull().defaultNow(),
    joinedAt: timestamp('joined_at', { withTimezone: true }),
    /**
     * Secciones del hogar que este miembro NO puede abrir. Sólo cuenta mientras
     * su rol es `viewer`: propietarios y admins lo ven todo. Lista de bloqueos,
     * no de permisos, para que una sección nueva aparezca sin migrar a nadie.
     */
    deniedSections: text('denied_sections')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
  },
  (t) => [
    primaryKey({ columns: [t.householdId, t.userId] }),
    index('household_members_user_idx').on(t.userId),
  ],
);

export const householdInvites = pgTable(
  'household_invites',
  {
    id: text('id').primaryKey(),
    householdId: text('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    role: householdRoleEnum('role').notNull(),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
  },
  (t) => [index('household_invites_household_idx').on(t.householdId)],
);

// ---------- Devices ------------------------------------------------------

export const devices = pgTable(
  'devices',
  {
    id: text('id').primaryKey(),
    householdId: text('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    type: deviceTypeEnum('type').notNull(),
    name: text('name').notNull(),
    haEntityId: text('ha_entity_id'),
    configEnc: text('config_enc'),
    enabled: boolean('enabled').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('devices_household_idx').on(t.householdId, t.type)],
);

export const cameras = pgTable('cameras', {
  deviceId: text('device_id')
    .primaryKey()
    .references(() => devices.id, { onDelete: 'cascade' }),
  model: text('model'),
  mac: text('mac'),
  rtspUrlEnc: text('rtsp_url_enc'),
  snapshotUrlEnc: text('snapshot_url_enc'),
  sdHttpUrlEnc: text('sd_http_url_enc'),
  go2rtcStreamId: text('go2rtc_stream_id'),
});

/**
 * Agente Android para cámaras tablet.
 * Almacena el estado de emparejamiento y los comandos pendientes que
 * el agente Android recoge via polling (/api/cameras/[id]/agent-poll).
 */
export const tabletAgents = pgTable('tablet_agents', {
  deviceId: text('device_id')
    .primaryKey()
    .references(() => devices.id, { onDelete: 'cascade' }),
  /** Secret de emparejamiento cifrado AES (null tras el primer pair). */
  pairingSecretEnc: text('pairing_secret_enc'),
  /** SHA-256 del token de agente emitido tras el pair. Null = no emparejado. */
  tokenHash: text('token_hash'),
  /** 'unpaired' | 'idle' | 'streaming' */
  status: text('status').notNull().default('unpaired'),
  /** Comando pendiente que el agente Android debe ejecutar. */
  pendingCommand: text('pending_command'),
  pairedAt: timestamp('paired_at', { withTimezone: true }),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
});

// ---------- Lights -------------------------------------------------------

export const lights = pgTable('lights', {
  deviceId: text('device_id')
    .primaryKey()
    .references(() => devices.id, { onDelete: 'cascade' }),
  model: text('model'),
});

// ---------- Thermostats --------------------------------------------------

export const thermostats = pgTable('thermostats', {
  deviceId: text('device_id')
    .primaryKey()
    .references(() => devices.id, { onDelete: 'cascade' }),
  model: text('model'),
  temperatureScale: real('temperature_scale').notNull().default(1),
});

export const thermostatSchedules = pgTable('thermostat_schedules', {
  id: text('id').primaryKey(),
  deviceId: text('device_id')
    .notNull()
    .references(() => devices.id, { onDelete: 'cascade' }),
  daysOfWeek: integer('days_of_week').array().notNull(),
  startTime: text('start_time').notNull(),
  temperature: real('temperature'),
  hvacMode: text('hvac_mode').notNull().default('heat'),
  haAutomationId: text('ha_automation_id'),
  enabled: boolean('enabled').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ---------- AC units -----------------------------------------------------

export const acUnits = pgTable('ac_units', {
  deviceId: text('device_id')
    .primaryKey()
    .references(() => devices.id, { onDelete: 'cascade' }),
  model: text('model'),
});

export const acSchedules = pgTable('ac_schedules', {
  id: text('id').primaryKey(),
  deviceId: text('device_id')
    .notNull()
    .references(() => devices.id, { onDelete: 'cascade' }),
  daysOfWeek: integer('days_of_week').array().notNull(),
  startTime: text('start_time').notNull(),
  temperature: real('temperature'),
  hvacMode: text('hvac_mode').notNull().default('cool'),
  fanMode: text('fan_mode'),
  haAutomationId: text('ha_automation_id'),
  enabled: boolean('enabled').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ---------- Robot vacuums ------------------------------------------------

export const vacuums = pgTable('vacuums', {
  deviceId: text('device_id')
    .primaryKey()
    .references(() => devices.id, { onDelete: 'cascade' }),
  model: text('model'),
  /** Opcional: binary_sensor de fregona/depósito, o select/number de nivel de agua. */
  waterTankEntityId: text('water_tank_entity_id'),
  /** Opcional: tuya-local publica la batería como sensor aparte, no como atributo. */
  batteryEntityId: text('battery_entity_id'),
  /** Opcional: minutos de limpieza que cuenta el propio robot. */
  cleanTimeEntityId: text('clean_time_entity_id'),
  /** Opcional: superficie limpiada que informa el robot. */
  cleanAreaEntityId: text('clean_area_entity_id'),
});

export const vacuumSchedules = pgTable('vacuum_schedules', {
  id: text('id').primaryKey(),
  deviceId: text('device_id')
    .notNull()
    .references(() => devices.id, { onDelete: 'cascade' }),
  daysOfWeek: integer('days_of_week').array().notNull(),
  startTime: text('start_time').notNull(),
  /** Hora de vuelta a la base. Null = el robot termina el ciclo por su cuenta. */
  endTime: text('end_time'),
  /** 'auto' | 'eco' */
  cleanMode: text('clean_mode').notNull().default('auto'),
  haAutomationId: text('ha_automation_id'),
  enabled: boolean('enabled').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Registro de limpiezas. Lo escribe el sondeo de `lib/vacuum-sessions.ts`:
 * una fila por limpieza, abierta (`ended_at` nulo) mientras el robot trabaja.
 */
export const vacuumSessions = pgTable(
  'vacuum_sessions',
  {
    id: text('id').primaryKey(),
    deviceId: text('device_id')
      .notNull()
      .references(() => devices.id, { onDelete: 'cascade' }),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    /** Última vez que se le vio trabajando: es el final real al cerrar. */
    lastActiveAt: timestamp('last_active_at', { withTimezone: true }).notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    batteryStart: integer('battery_start'),
    batteryEnd: integer('battery_end'),
    cleanMinutes: integer('clean_minutes'),
    /** Superficie al empezar, para saber si el valor cambió de verdad. */
    areaStart: real('area_start'),
    cleanArea: real('clean_area'),
    /** Estado con el que terminó: docked, idle, error… */
    endState: text('end_state'),
  },
  (t) => [index('vacuum_sessions_device_idx').on(t.deviceId, t.startedAt)],
);

// ---------- Arenero ------------------------------------------------------

/** Lo que se recuerda entre pasadas para avisar de un fallo una sola vez. */
export interface LitterAlertState {
  /** Fallos activos ya avisados: id de entidad, `status:<valor>` u `offline`. */
  active: string[];
}

/*
 * Arenero automático. Igual que el robot, se guarda qué entidad de HA hace
 * cada papel y no la integración: el mismo arenero puede llegar por la Tuya
 * oficial o por tuya-local con nombres distintos. `devices.ha_entity_id` es la
 * entidad de estado.
 */
export const litterBoxes = pgTable('litter_boxes', {
  deviceId: text('device_id')
    .primaryKey()
    .references(() => devices.id, { onDelete: 'cascade' }),
  model: text('model'),
  /** Botón, interruptor o script de cada acción. */
  cleanEntityId: text('clean_entity_id'),
  emptyEntityId: text('empty_entity_id'),
  resetEntityId: text('reset_entity_id'),
  /** Interruptor de la limpieza automática tras cada visita. */
  autoCleanEntityId: text('auto_clean_entity_id'),
  /** number: cuánto espera a limpiar después de que salga el gato. */
  cleanDelayEntityId: text('clean_delay_entity_id'),
  /** Peso del gato que publica el arenero tras cada visita. */
  weightEntityId: text('weight_entity_id'),
  /** Contador de visitas del día: cada subida es una visita. */
  visitsEntityId: text('visits_entity_id'),
  durationEntityId: text('duration_entity_id'),
  /** 'daily_total' (segundos acumulados del día) | 'per_visit' (la última visita). */
  durationMode: text('duration_mode').notNull().default('daily_total'),
  /** binary_sensor de fallo: `on` es un problema (bolsa llena, cajón fuera…). */
  faultEntityIds: text('fault_entity_ids').array().notNull().default([]),
  /** Desde cuántos segundos dentro se cuenta como caca (estimación). */
  poopMinSeconds: integer('poop_min_seconds').notNull().default(90),
  /** Hasta dónde se ha leído ya el historial de HA. */
  historyCursor: timestamp('history_cursor', { withTimezone: true }),
  /** Día (Madrid) en que ya salió el resumen de la víspera. */
  lastSummaryDate: date('last_summary_date', { mode: 'string' }),
  alertState: jsonb('alert_state').$type<LitterAlertState>(),
});

/** Gatos del hogar, con el peso que sirve para saber quién ha ido. */
export const litterCats = pgTable(
  'litter_cats',
  {
    id: text('id').primaryKey(),
    householdId: text('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    referenceWeightKg: real('reference_weight_kg').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('litter_cats_household_idx').on(t.householdId)],
);

/**
 * Una fila por visita al arenero. La escribe `lib/litter-visits.ts` a partir
 * del historial de HA; gato y tipo se calculan y se pueden corregir a mano.
 */
export const litterVisits = pgTable(
  'litter_visits',
  {
    id: text('id').primaryKey(),
    deviceId: text('device_id')
      .notNull()
      .references(() => devices.id, { onDelete: 'cascade' }),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
    weightKg: real('weight_kg'),
    durationS: integer('duration_s'),
    catId: text('cat_id').references(() => litterCats.id, { onDelete: 'set null' }),
    catManual: boolean('cat_manual').notNull().default(false),
    /** 'pee' | 'poop' | 'unknown' */
    kind: text('kind').notNull().default('unknown'),
    kindManual: boolean('kind_manual').notNull().default(false),
  },
  // Único: el historial se relee con solape y la misma visita no debe entrar dos veces.
  (t) => [uniqueIndex('litter_visits_device_time_uniq').on(t.deviceId, t.occurredAt)],
);

// ---------- Push & audit -------------------------------------------------

export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    endpoint: text('endpoint').notNull(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('push_subscriptions_endpoint_uniq').on(t.endpoint),
    index('push_subscriptions_user_idx').on(t.userId),
  ],
);

export const auditLog = pgTable(
  'audit_log',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    target: text('target'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>(),
    ipHash: text('ip_hash'),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('audit_log_user_idx').on(t.userId, t.createdAt),
    index('audit_log_action_idx').on(t.action, t.createdAt),
  ],
);

// ---------- Camera motion events -----------------------------------------

export const cameraMotionEvents = pgTable(
  'camera_motion_events',
  {
    id: text('id').primaryKey(),
    deviceId: text('device_id')
      .notNull()
      .references(() => devices.id, { onDelete: 'cascade' }),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
    /** 'motion' | 'sound' | 'human' | 'animal'. Con persona y mascota manda 'human'. */
    type: text('type').notNull().default('motion'),
    clipUrl: text('clip_url').notNull().default(''),
    /**
     * Vacío: nadie ha mirado el clip (sonidos, tabletas y filas antiguas).
     * 'light': sólo cambió la luz del día; no avisa ni cuenta como movimiento.
     */
    recognition: text('recognition').$type<'pending' | 'done' | 'failed' | 'light' | 'still'>(),
    hasPerson: boolean('has_person').notNull().default(false),
    hasPet: boolean('has_pet').notNull().default(false),
    /** `<carpeta>/<fichero>` del clip en la SD de la cámara. */
    clipRef: text('clip_ref'),
    /** Cuándo llegó el aviso: de ahí cuenta el plazo para mirar el clip. */
    queuedAt: timestamp('queued_at', { withTimezone: true }),
  },
  (t) => [
    index('camera_motion_events_device_idx').on(t.deviceId, t.occurredAt),
    uniqueIndex('camera_motion_events_clip_uniq').on(t.deviceId, t.clipRef),
    index('camera_motion_events_pending_idx').on(t.queuedAt).where(sql`${t.recognition} = 'pending'`),
  ],
);

/**
 * Registro interno de fallos de cámara (directo, snapshot y grabaciones), sólo
 * visible para el super admin. Lo escriben tanto las rutas del servidor como el
 * navegador: un 524 de Cloudflare o una sesión HLS caducada sólo los ve el
 * cliente, nunca llegan a la app. Se purga solo pasados unos días.
 */
export const cameraDiagLog = pgTable(
  'camera_diag_log',
  {
    id: text('id').primaryKey(),
    deviceId: text('device_id')
      .notNull()
      .references(() => devices.id, { onDelete: 'cascade' }),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
    /** 'server' | 'client' */
    source: text('source').notNull(),
    /** 'error' | 'warn' | 'info' */
    level: text('level').notNull(),
    /** Fase: webrtc, hls-master, hls-seg, player, snapshot, recordings… */
    stage: text('stage').notNull(),
    httpStatus: integer('http_status'),
    message: text('message').notNull(),
    /** 'lan' | 'external' (vía túnel de Cloudflare) | null si no se sabe. */
    network: text('network'),
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    detail: jsonb('detail').$type<Record<string, unknown>>(),
  },
  (t) => [
    index('camera_diag_log_device_idx').on(t.deviceId, t.occurredAt),
    index('camera_diag_log_time_idx').on(t.occurredAt),
  ],
);

// ---------- Streaming (minero de drops de Twitch) -------------------------

/**
 * Fila única (`id = 'default'`) con todo el estado del minero que Avyra
 * gobierna: qué restaurar al encender y en qué punto va la automatización.
 *
 * El minero persiste `games_to_watch` en su propio disco, pero apagar consiste
 * precisamente en vaciarlo a `[]` para que deje de acumular minutos, así que
 * ese valor se perdería si no lo guardásemos aquí antes.
 *
 * Los tramos de entrada y salida se sortean UNA vez por emisión y se guardan.
 * Sortearlos en cada comprobación daría una distribución rarísima y, peor,
 * un reinicio del contenedor cambiaría la hora elegida a mitad de emisión.
 *
 * El visor propio («Viendo ahora») es independiente del minero de drops: ve al
 * canal seguido mandando minutos vistos, juegue a lo que juegue.
 */
/** Lo que se recuerda de un canal seguido entre comprobaciones. */
export interface FollowSessionRow {
  live: boolean;
  /** `stream.id` de Twitch de la emisión a la que se refiere el resto. */
  streamId?: string;
  channelId?: number;
  startedAt?: string;
  gameName?: string | null;
  gameId?: string | null;
  joinAfterMin?: number;
  leaveAfterMin?: number;
  /** Mando a mano; vale sólo para esta emisión. */
  manual?: 'on' | 'off';
}

export const streamingMinerSnapshot = pgTable('streaming_miner_snapshot', {
  id: text('id').primaryKey(),

  // ── Qué vigilar ──────────────────────────────────────────────────────────
  targetGames: jsonb('target_games').$type<string[]>().notNull().default([]),
  preferredChannelId: integer('preferred_channel_id'),
  preferredChannelName: text('preferred_channel_name'),

  // ── Automatización ───────────────────────────────────────────────────────
  /** Si está armada, cada tick puede encender o apagar por su cuenta. */
  autoEnabled: boolean('auto_enabled').notNull().default(false),
  /** `stream.id` de Twitch: cambia con cada emisión, así que identifica sesión. */
  sessionKey: text('session_key'),
  /** Inicio de la emisión en curso, según Twitch. */
  sessionStartedAt: timestamp('session_started_at', { withTimezone: true }),
  /** Minutos de emisión tras los cuales entramos. Sorteado en 60-120. */
  joinAfterMin: integer('join_after_min'),
  /** Minutos de emisión tras los cuales salimos. Sorteado en 240-300. */
  leaveAfterMin: integer('leave_after_min'),
  /** Cuándo entramos de verdad en esta sesión. */
  joinedAt: timestamp('joined_at', { withTimezone: true }),
  /** Puesto al salir: impide volver a entrar en la misma emisión. */
  finishedAt: timestamp('finished_at', { withTimezone: true }),

  // ── Visor propio del canal seguido ───────────────────────────────────────
  /** «Viendo ahora»: se manda un minuto visto al canal seguido cada minuto. */
  viewerOn: boolean('viewer_on').notNull().default(false),
  /** Identificador de dispositivo propio y estable, como el de un navegador. */
  viewerDeviceId: text('viewer_device_id'),
  /** Último identificador de usuario de Twitch conocido, por si el minero cae. */
  viewerUserId: text('viewer_user_id'),
  /** Emisión a la que se refieren los minutos contados. */
  viewerSessionKey: text('viewer_session_key'),
  viewerMinutes: integer('viewer_minutes').notNull().default(0),
  viewerLastAt: timestamp('viewer_last_at', { withTimezone: true }),
  viewerLastNote: text('viewer_last_note'),

  // ── Rotación de juegos ───────────────────────────────────────────────────
  /** Minado encendido. `null`: todavía no se ha deducido de la lista del minero. */
  dropsOn: boolean('drops_on'),
  /** Juegos sin vincular (insignias o emoticonos) que el usuario ha marcado. */
  includedGames: jsonb('included_games').$type<string[]>().notNull().default([]),
  /** Juego que va el primero hasta que no le quede nada. */
  forcedGame: text('forced_game'),

  // ── Lista de canales seguidos ────────────────────────────────────────────
  /** Por orden de prioridad. `null`: vale el canal único anterior. */
  followedChannels: jsonb('followed_channels').$type<string[]>(),
  /** Por canal: estado, tramos sorteados de la emisión y mando a mano. */
  followSessions: jsonb('follow_sessions')
    .$type<Record<string, FollowSessionRow>>()
    .notNull()
    .default({}),
  /** Comprobaciones seguidas con el minero sin ver nada. */
  idleTicks: integer('idle_ticks').notNull().default(0),

  // ── Diagnóstico para la interfaz ─────────────────────────────────────────
  lastTickAt: timestamp('last_tick_at', { withTimezone: true }),
  lastTickNote: text('last_tick_note'),

  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// ---------- Lista de la compra ------------------------------------------

/**
 * Preferencias de la sección Compra por hogar. Las listas viven en Alexa (vía
 * Home Assistant); aquí sólo se guarda en qué orden se muestran.
 */
export const shoppingListPrefs = pgTable('shopping_list_prefs', {
  householdId: text('household_id')
    .primaryKey()
    .references(() => households.id, { onDelete: 'cascade' }),
  /** Entidades `todo.*` en el orden elegido; la primera se abre por defecto. */
  listOrder: jsonb('list_order').$type<string[]>().notNull().default([]),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// ---------- Avisos por dispositivo ---------------------------------------

/*
 * Interruptor de avisos push de cada aparato, por usuario: a uno le puede
 * interesar la luz del salón y a otro no. Sin fila manda el valor por defecto
 * de la categoría (las luces vienen apagadas, el resto encendido), así que un
 * aparato nuevo no necesita que nadie le cree nada.
 */
export const devicePushPrefs = pgTable(
  'device_push_prefs',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    deviceId: text('device_id')
      .notNull()
      .references(() => devices.id, { onDelete: 'cascade' }),
    enabled: boolean('enabled').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.deviceId] })],
);

// ---------- Finanzas -----------------------------------------------------

/*
 * Sección Finanzas, sólo super admin. Todo cuelga del usuario (no del hogar):
 * son cuentas personales y la sección no se comparte con los miembros.
 *
 * Importes en céntimos (bigint) para no arrastrar errores de coma flotante.
 * Las fechas de calendario van en `date` (sin hora): el banco no da la hora y
 * una fecha con zona horaria movería movimientos de día al cruzar medianoche.
 */

/**
 * Una deuda: hipoteca, préstamo, deuda familiar… El saldo es una foto a
 * `balance_as_of`; lo pendiente hoy se proyecta a partir de ella con la cuota
 * y el interés, sin tener que actualizarlo a mano cada mes.
 */
export const financeDebts = pgTable(
  'finance_debts',
  {
    id: text('id').primaryKey(),
    ownerUserId: text('owner_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    lender: text('lender'),
    /** 'mortgage' | 'loan' | 'family' | 'other' */
    kind: text('kind').notNull().default('loan'),
    /** Capital pendiente a `balance_as_of`. Null si no se sabe. */
    balanceCents: bigint('balance_cents', { mode: 'number' }),
    balanceAsOf: date('balance_as_of', { mode: 'string' }).notNull(),
    /** Parte de la cuota que amortiza esta deuda. */
    monthlyPaymentCents: bigint('monthly_payment_cents', { mode: 'number' }).notNull(),
    paymentDay: integer('payment_day'),
    /** TIN anual en %. Null: se deduce de la fecha de fin, o 0 si no hay. */
    annualRate: real('annual_rate'),
    endDate: date('end_date', { mode: 'string' }),
    /** Fin del tramo fijo de una hipoteca mixta: desde ahí el tipo es variable. */
    rateReviewDate: date('rate_review_date', { mode: 'string' }),
    /** Texto que aparece en el movimiento del banco que paga la cuota. */
    matchText: text('match_text'),
    /** Importe del cargo en el banco si no coincide con la cuota (p. ej. 345 € por 300 €). */
    matchAmountCents: bigint('match_amount_cents', { mode: 'number' }),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('finance_debts_owner_idx').on(t.ownerUserId)],
);

/** Pago o ingreso fijo que no es una deuda: luz, seguros, suscripciones, nómina. */
export const financeRecurring = pgTable(
  'finance_recurring',
  {
    id: text('id').primaryKey(),
    ownerUserId: text('owner_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** Con signo: negativo es gasto, positivo ingreso. Si varía, el habitual. */
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    dayOfMonth: integer('day_of_month'),
    matchText: text('match_text'),
    /** Si está puesto, el movimiento tiene que ser exactamente de este importe. */
    matchAmountCents: bigint('match_amount_cents', { mode: 'number' }),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('finance_recurring_owner_idx').on(t.ownerUserId)],
);

/** Cada subida de un Excel del banco, para poder deshacerla. */
export const financeImports = pgTable(
  'finance_imports',
  {
    id: text('id').primaryKey(),
    ownerUserId: text('owner_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Últimos 4 dígitos de la cuenta; el número completo no se guarda. */
    account: text('account').notNull(),
    rowsTotal: integer('rows_total').notNull(),
    rowsNew: integer('rows_new').notNull(),
    rowsUpdated: integer('rows_updated').notNull(),
    dateFrom: date('date_from', { mode: 'string' }),
    dateTo: date('date_to', { mode: 'string' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('finance_imports_owner_idx').on(t.ownerUserId, t.createdAt)],
);

/**
 * Movimiento bancario importado. La descripción y el comentario van cifrados
 * (nombres de personas en los Bizum, comercios…): un volcado de la BD deja ver
 * importes y fechas, pero no a quién ni dónde.
 *
 * `dedupe_key` identifica el movimiento entre exportaciones solapadas: hash de
 * cuenta + fecha + importe + saldo resultante. El saldo hace la posición única
 * en la cadena, y no entra la descripción porque ING la retoca al liquidar.
 */
export const financeTransactions = pgTable(
  'finance_transactions',
  {
    id: text('id').primaryKey(),
    ownerUserId: text('owner_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    account: text('account').notNull(),
    valueDate: date('value_date', { mode: 'string' }).notNull(),
    amountCents: bigint('amount_cents', { mode: 'number' }).notNull(),
    balanceCents: bigint('balance_cents', { mode: 'number' }),
    category: text('category'),
    subcategory: text('subcategory'),
    descriptionEnc: text('description_enc').notNull(),
    commentEnc: text('comment_enc'),
    dedupeKey: text('dedupe_key').notNull(),
    importId: text('import_id').references(() => financeImports.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('finance_transactions_dedupe_uniq').on(t.ownerUserId, t.dedupeKey),
    index('finance_transactions_owner_date_idx').on(t.ownerUserId, t.valueDate),
    index('finance_transactions_import_idx').on(t.importId),
  ],
);

// ---------- Familia y kiosco ---------------------------------------------

/*
 * Sección Familia (agenda, tareas, notas, fútbol) y pantalla de kiosco.
 *
 * Los días van en `date` y los instantes en `timestamptz`. Un evento con hora
 * guarda `starts_at`/`ends_at`; uno de día completo guarda `start_date`/`end_date`
 * (un día de calendario no es un instante: moverlo de zona lo cambiaría de día).
 * Los eventos que se repiten guardan en `exdates` los días (de Madrid) cancelados.
 */

/** Perfil de una persona de la familia; puede no tener cuenta (los niños). */
export const familyMembers = pgTable(
  'family_members',
  {
    id: text('id').primaryKey(),
    householdId: text('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    kind: text('kind', { enum: ['adult', 'child'] }).notNull().default('adult'),
    color: text('color').notNull(),
    emoji: text('emoji'),
    birthDate: date('birth_date', { mode: 'string' }),
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('family_members_household_idx').on(t.householdId),
    uniqueIndex('family_members_household_user_uniq')
      .on(t.householdId, t.userId)
      .where(sql`${t.userId} IS NOT NULL`),
    check('family_members_kind_chk', sql`${t.kind} IN ('adult', 'child')`),
  ],
);

export const familyEvents = pgTable(
  'family_events',
  {
    id: text('id').primaryKey(),
    householdId: text('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    category: text('category', { enum: ['medical', 'school', 'visit', 'event', 'other'] })
      .notNull()
      .default('event'),
    allDay: boolean('all_day').notNull().default(false),
    startsAt: timestamp('starts_at', { withTimezone: true }),
    endsAt: timestamp('ends_at', { withTimezone: true }),
    startDate: date('start_date', { mode: 'string' }),
    endDate: date('end_date', { mode: 'string' }),
    location: text('location'),
    notes: text('notes'),
    /** RRULE construida por el servidor desde el formulario, nunca texto libre. */
    rrule: text('rrule'),
    exdates: date('exdates', { mode: 'string' })
      .array()
      .notNull()
      .default(sql`'{}'::date[]`),
    remindMinutes: integer('remind_minutes'),
    createdByUserId: text('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    /** Si se añadió desde una pantalla: sólo eso se puede borrar desde ella. */
    createdByKioskId: text('created_by_kiosk_id').references(() => kioskDevices.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('family_events_household_idx').on(t.householdId),
    check(
      'family_events_category_chk',
      sql`${t.category} IN ('medical', 'school', 'visit', 'event', 'other')`,
    ),
    check(
      'family_events_when_chk',
      sql`(${t.allDay} AND ${t.startDate} IS NOT NULL AND ${t.endDate} IS NOT NULL AND ${t.endDate} >= ${t.startDate} AND ${t.startsAt} IS NULL AND ${t.endsAt} IS NULL)
        OR (NOT ${t.allDay} AND ${t.startsAt} IS NOT NULL AND ${t.endsAt} IS NOT NULL AND ${t.endsAt} >= ${t.startsAt} AND ${t.startDate} IS NULL AND ${t.endDate} IS NULL)`,
    ),
    check(
      'family_events_remind_chk',
      sql`${t.remindMinutes} IS NULL OR ${t.remindMinutes} IN (15, 60, 1440)`,
    ),
  ],
);

/** A quién afecta un evento. Sin filas = toda la familia. */
export const familyEventMembers = pgTable(
  'family_event_members',
  {
    eventId: text('event_id')
      .notNull()
      .references(() => familyEvents.id, { onDelete: 'cascade' }),
    memberId: text('member_id')
      .notNull()
      .references(() => familyMembers.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.eventId, t.memberId] }),
    index('family_event_members_member_idx').on(t.memberId),
  ],
);

/**
 * Calendarios externos de sólo lectura (iCal). La URL va cifrada: la dirección
 * secreta de Google da acceso de lectura a todo el calendario. `url_host` es lo
 * único que vuelve al cliente.
 */
export const familyCalendars = pgTable(
  'family_calendars',
  {
    id: text('id').primaryKey(),
    householdId: text('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ['calendar', 'football'] }).notNull().default('calendar'),
    name: text('name').notNull(),
    urlEnc: text('url_enc').notNull(),
    urlHost: text('url_host').notNull(),
    color: text('color').notNull(),
    memberId: text('member_id').references(() => familyMembers.id, { onDelete: 'set null' }),
    /** Clave del preset de equipo (`atletico`, `osasuna`…) o null si es una URL propia. */
    preset: text('preset'),
    enabled: boolean('enabled').notNull().default(true),
    lastSuccessAt: timestamp('last_success_at', { withTimezone: true }),
    lastError: text('last_error'),
    lastErrorAt: timestamp('last_error_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('family_calendars_household_idx').on(t.householdId),
    check('family_calendars_kind_chk', sql`${t.kind} IN ('calendar', 'football')`),
  ],
);

/** Pantallas de kiosco. Sólo se guarda el hash del secreto de la URL. */
export const kioskDevices = pgTable(
  'kiosk_devices',
  {
    id: text('id').primaryKey(),
    householdId: text('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    locale: text('locale', { enum: ['es', 'en', 'fr'] }).notNull().default('es'),
    tokenHash: text('token_hash').notNull(),
    createdByUserId: text('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('kiosk_devices_token_hash_uniq').on(t.tokenHash),
    index('kiosk_devices_household_idx').on(t.householdId),
    check('kiosk_devices_locale_chk', sql`${t.locale} IN ('es', 'en', 'fr')`),
  ],
);

/**
 * Control remoto de un kiosco nativo: ajustes que manda Avyra y último informe del
 * iPad. Sin fila = valores por defecto (`lib/kiosk/control-logic.ts`).
 */
export const kioskDeviceControl = pgTable(
  'kiosk_device_control',
  {
    deviceId: text('device_id')
      .primaryKey()
      .references(() => kioskDevices.id, { onDelete: 'cascade' }),
    settings: jsonb('settings'),
    status: jsonb('status'),
    statusAt: timestamp('status_at', { withTimezone: true }),
    updatedByUserId: text('updated_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
);

/** Tareas y quehaceres: puntuales, diarios o semanales (weekdays: 0 = lunes … 6 = domingo). */
export const familyTasks = pgTable(
  'family_tasks',
  {
    id: text('id').primaryKey(),
    householdId: text('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    emoji: text('emoji'),
    memberId: text('member_id').references(() => familyMembers.id, { onDelete: 'set null' }),
    schedule: text('schedule', { enum: ['once', 'daily', 'weekly'] }).notNull().default('once'),
    weekdays: smallint('weekdays')
      .array()
      .notNull()
      .default(sql`'{}'::smallint[]`),
    dueDate: date('due_date', { mode: 'string' }),
    createdByUserId: text('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    /** Si se añadió desde una pantalla: sólo eso se puede borrar desde ella. */
    createdByKioskId: text('created_by_kiosk_id').references(() => kioskDevices.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('family_tasks_household_idx').on(t.householdId),
    check('family_tasks_schedule_chk', sql`${t.schedule} IN ('once', 'daily', 'weekly')`),
    check(
      'family_tasks_weekdays_chk',
      sql`${t.schedule} <> 'weekly' OR cardinality(${t.weekdays}) > 0`,
    ),
  ],
);

/** Una tarea hecha un día. Una tarea puntual está hecha si tiene alguna fila. */
export const familyTaskCompletions = pgTable(
  'family_task_completions',
  {
    taskId: text('task_id')
      .notNull()
      .references(() => familyTasks.id, { onDelete: 'cascade' }),
    day: date('day', { mode: 'string' }).notNull(),
    completedAt: timestamp('completed_at', { withTimezone: true }).notNull().defaultNow(),
    byUserId: text('by_user_id').references(() => users.id, { onDelete: 'set null' }),
    byKioskId: text('by_kiosk_id').references(() => kioskDevices.id, { onDelete: 'set null' }),
  },
  (t) => [primaryKey({ columns: [t.taskId, t.day] })],
);

/**
 * Retos de los niños (weekdays: 0 = lunes … 6 = domingo). Van aparte de las
 * tareas: sólo son de niños, tienen tres niveles y suman para un premio.
 */
export const familyChallenges = pgTable(
  'family_challenges',
  {
    id: text('id').primaryKey(),
    householdId: text('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    memberId: text('member_id')
      .notNull()
      .references(() => familyMembers.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    emoji: text('emoji'),
    weekdays: smallint('weekdays').array().notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    createdByUserId: text('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('family_challenges_household_idx').on(t.householdId),
    check('family_challenges_title_chk', sql`char_length(${t.title}) BETWEEN 1 AND 60`),
    check('family_challenges_weekdays_chk', sql`cardinality(${t.weekdays}) > 0`),
  ],
);

/** La carita de un reto en un día. Sin fila = sin marcar. */
export const familyChallengeMarks = pgTable(
  'family_challenge_marks',
  {
    challengeId: text('challenge_id')
      .notNull()
      .references(() => familyChallenges.id, { onDelete: 'cascade' }),
    day: date('day', { mode: 'string' }).notNull(),
    level: text('level', { enum: ['green', 'orange', 'red'] }).notNull(),
    markedAt: timestamp('marked_at', { withTimezone: true }).notNull().defaultNow(),
    byUserId: text('by_user_id').references(() => users.id, { onDelete: 'set null' }),
    byKioskId: text('by_kiosk_id').references(() => kioskDevices.id, { onDelete: 'set null' }),
  },
  (t) => [
    primaryKey({ columns: [t.challengeId, t.day] }),
    check('family_challenge_marks_level_chk', sql`${t.level} IN ('green', 'orange', 'red')`),
  ],
);

/** El premio semanal de un niño: cuántas caritas verdes y qué se gana. */
export const familyRewards = pgTable(
  'family_rewards',
  {
    memberId: text('member_id')
      .primaryKey()
      .references(() => familyMembers.id, { onDelete: 'cascade' }),
    householdId: text('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    goal: integer('goal').notNull(),
    prize: text('prize').notNull().default(''),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('family_rewards_household_idx').on(t.householdId),
    check('family_rewards_goal_chk', sql`${t.goal} BETWEEN 1 AND 200`),
    check('family_rewards_prize_chk', sql`char_length(${t.prize}) <= 80`),
  ],
);

/** Tablón de notas cortas. `author_name` es una foto del nombre al escribirla. */
export const familyNotes = pgTable(
  'family_notes',
  {
    id: text('id').primaryKey(),
    householdId: text('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    body: text('body').notNull(),
    color: text('color').notNull().default('yellow'),
    pinned: boolean('pinned').notNull().default(false),
    authorUserId: text('author_user_id').references(() => users.id, { onDelete: 'set null' }),
    authorKioskId: text('author_kiosk_id').references(() => kioskDevices.id, { onDelete: 'set null' }),
    authorName: text('author_name').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('family_notes_household_idx').on(t.householdId),
    check('family_notes_body_chk', sql`char_length(${t.body}) BETWEEN 1 AND 280`),
  ],
);

/**
 * Registro de avisos de agenda ya enviados. Se inserta ANTES de enviar y sólo
 * se envía si la inserción devuelve fila, así que el resumen y cada recordatorio
 * salen una sola vez aunque haya reinicios o dos pasadas a la vez.
 */
export const familyPushLog = pgTable(
  'family_push_log',
  {
    householdId: text('household_id')
      .notNull()
      .references(() => households.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.householdId, t.key] })],
);

// ---------- Currículum ---------------------------------------------------

/*
 * Sección Currículum (solo el super admin): el banco de experiencia versionado,
 * las ofertas con su selección y sus PDF, y los tokens del kit local. Todo va
 * por usuario, no por hogar.
 */

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return 'bytea';
  },
});

export const cvBankVersions = pgTable(
  'cv_bank_versions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    /** `major.minor.patch`, solo para enseñarla (ver `lib/cv/version-label.ts`). NULL en filas anteriores. */
    label: text('label'),
    /** El texto tal cual se guardó: el PC recibe exactamente este fichero. */
    raw: text('raw').notNull(),
    content: jsonb('content').notNull(),
    /** sha256 del JSON canónico (claves ordenadas, sin espacios). */
    hash: text('hash').notNull(),
    source: text('source', { enum: ['app', 'pc', 'import'] }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('cv_bank_versions_user_version_uniq').on(t.userId, t.version),
    check('cv_bank_versions_source_chk', sql`${t.source} IN ('app', 'pc', 'import')`),
  ],
);

export const CV_POSTING_STATUSES = ['queued', 'selecting', 'rendering', 'ready', 'failed'] as const;
export type CvPostingStatus = (typeof CV_POSTING_STATUSES)[number];

export const cvPostings = pgTable(
  'cv_postings',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    slug: text('slug').notNull(),
    kind: text('kind', { enum: ['posting', 'general'] }).notNull().default('posting'),
    source: text('source', { enum: ['app', 'bookmarklet', 'import'] }).notNull().default('app'),
    title: text('title'),
    company: text('company'),
    location: text('location'),
    url: text('url'),
    postingText: text('posting_text'),
    langChoice: text('lang_choice', { enum: ['auto', 'en', 'es'] }).notNull().default('auto'),
    lang: text('lang', { enum: ['en', 'es'] }),
    status: text('status', { enum: CV_POSTING_STATUSES }).notNull().default('queued'),
    errorCode: text('error_code'),
    errorDetail: text('error_detail'),
    selection: jsonb('selection'),
    headlineBase: text('headline_base'),
    summaryBase: text('summary_base'),
    bankVersion: integer('bank_version'),
    approach: text('approach'),
    gaps: jsonb('gaps').$type<string[]>(),
    editorialWarnings: jsonb('editorial_warnings').$type<string[]>(),
    /** Datos clave de la oferta (ver `lib/cv/facts.ts`) y, si fallaron, el código del error. */
    facts: jsonb('facts').$type<{
      company: string;
      location: string;
      workMode: string;
      salary: string;
      technologies: string[];
      highlights: string[];
    }>(),
    factsError: text('facts_error'),
    letterRequested: boolean('letter_requested').notNull().default(false),
    letterText: text('letter_text'),
    queuedAt: timestamp('queued_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('cv_postings_user_slug_uniq').on(t.userId, t.slug),
    index('cv_postings_user_created_idx').on(t.userId, t.createdAt),
    index('cv_postings_status_idx').on(t.status, t.queuedAt),
    check('cv_postings_kind_chk', sql`${t.kind} IN ('posting', 'general')`),
    check('cv_postings_source_chk', sql`${t.source} IN ('app', 'bookmarklet', 'import')`),
    check('cv_postings_lang_choice_chk', sql`${t.langChoice} IN ('auto', 'en', 'es')`),
    check(
      'cv_postings_status_chk',
      sql`${t.status} IN ('queued', 'selecting', 'rendering', 'ready', 'failed')`,
    ),
  ],
);

export const CV_FILE_KINDS = ['cv_pdf', 'cv_tex', 'letter_pdf', 'letter_tex', 'attachment'] as const;
export type CvFileKind = (typeof CV_FILE_KINDS)[number];

export const cvFiles = pgTable(
  'cv_files',
  {
    id: text('id').primaryKey(),
    postingId: text('posting_id')
      .notNull()
      .references(() => cvPostings.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: CV_FILE_KINDS }).notNull(),
    fileName: text('file_name').notNull(),
    mime: text('mime').notNull(),
    bytes: bytea('bytes').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('cv_files_posting_idx').on(t.postingId),
    check(
      'cv_files_kind_chk',
      sql`${t.kind} IN ('cv_pdf', 'cv_tex', 'letter_pdf', 'letter_tex', 'attachment')`,
    ),
  ],
);

export const CV_QUESTION_STATUSES = ['queued', 'answering', 'ready', 'failed'] as const;
export type CvQuestionStatus = (typeof CV_QUESTION_STATUSES)[number];

/** Preguntas del proceso de selección de una oferta; el dueño es el de la oferta. */
export const cvQuestions = pgTable(
  'cv_questions',
  {
    id: text('id').primaryKey(),
    postingId: text('posting_id')
      .notNull()
      .references(() => cvPostings.id, { onDelete: 'cascade' }),
    question: text('question').notNull(),
    status: text('status', { enum: CV_QUESTION_STATUSES }).notNull().default('queued'),
    answer: text('answer'),
    /** Avisos para el dueño: lo que el banco no cubre o debe confirmar él. */
    notes: jsonb('notes').$type<string[]>(),
    errorCode: text('error_code'),
    errorDetail: text('error_detail'),
    bankVersion: integer('bank_version'),
    queuedAt: timestamp('queued_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('cv_questions_posting_idx').on(t.postingId, t.createdAt),
    index('cv_questions_status_idx').on(t.status, t.queuedAt),
    check('cv_questions_status_chk', sql`${t.status} IN ('queued', 'answering', 'ready', 'failed')`),
  ],
);

export const CV_APPLICATION_STATUSES = [
  'sent',
  'received',
  'in_process',
  'technical_test',
  'offer',
  'rejected',
  'no_reply',
] as const;

/** Historial de una candidatura. Su estado es el de la entrada más reciente; sin entradas, sin enviar. */
export const cvApplicationEvents = pgTable(
  'cv_application_events',
  {
    id: text('id').primaryKey(),
    postingId: text('posting_id')
      .notNull()
      .references(() => cvPostings.id, { onDelete: 'cascade' }),
    status: text('status', { enum: CV_APPLICATION_STATUSES }).notNull(),
    happenedOn: date('happened_on').notNull(),
    note: text('note'),
    /** Quién la escribió: el dueño a mano o la revisión del correo. */
    source: text('source', { enum: ['manual', 'mail'] }).notNull().default('manual'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('cv_application_events_posting_idx').on(t.postingId, t.happenedOn, t.createdAt),
    check(
      'cv_application_events_status_chk',
      sql`${t.status} IN ('sent', 'received', 'in_process', 'technical_test', 'offer', 'rejected', 'no_reply')`,
    ),
  ],
);

/** Buzón que se revisa a diario en busca de respuestas. La contraseña va cifrada. */
export const cvMailAccount = pgTable('cv_mail_account', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  address: text('address').notNull(),
  passwordEnc: text('password_enc').notNull(),
  /** Inicio de la última revisión completa: de ahí parte la siguiente. */
  lastCheckedAt: timestamp('last_checked_at', { withTimezone: true }),
  lastAttemptAt: timestamp('last_attempt_at', { withTimezone: true }),
  failingSince: timestamp('failing_since', { withTimezone: true }),
  /** Sólo el código del fallo, nunca texto del servidor ni de un correo. */
  lastError: text('last_error'),
  notifiedAt: timestamp('notified_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const CV_MAIL_OUTCOMES = ['recorded', 'doubtful', 'ignored'] as const;

/** Correos ya examinados, sólo como huella: sirve para no apuntar dos veces el mismo. */
export const cvMailMessages = pgTable(
  'cv_mail_messages',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    messageHash: text('message_hash').notNull(),
    threadHash: text('thread_hash'),
    postingId: text('posting_id').references(() => cvPostings.id, { onDelete: 'set null' }),
    outcome: text('outcome', { enum: CV_MAIL_OUTCOMES }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'cv_mail_messages_pk', columns: [t.userId, t.messageHash] }),
    index('cv_mail_messages_created_idx').on(t.createdAt),
    check('cv_mail_messages_outcome_chk', sql`${t.outcome} IN ('recorded', 'doubtful', 'ignored')`),
  ],
);

export const cvApiTokens = pgTable(
  'cv_api_tokens',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    tokenHash: text('token_hash').notNull(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('cv_api_tokens_token_hash_uniq').on(t.tokenHash),
    index('cv_api_tokens_user_idx').on(t.userId),
  ],
);

// ---------- Fuera de casa -------------------------------------------------

/**
 * Modo «Fuera de casa», una fila por hogar (sin fila = apagado). `restoring` es
 * la vuelta: sigue ahí hasta que todo lo que se tocó está como antes.
 * La forma de los jsonb está en `lib/away-mode-logic.ts` y `away-mode-engine.ts`.
 */
export const awayMode = pgTable(
  'away_mode',
  {
    householdId: text('household_id')
      .primaryKey()
      .references(() => households.id, { onDelete: 'cascade' }),
    status: text('status', { enum: ['off', 'on', 'restoring'] }).notNull().default('off'),
    settings: jsonb('settings'),
    /** Cómo estaba todo antes de activarlo. */
    snapshot: jsonb('snapshot'),
    progress: jsonb('progress'),
    activatedAt: timestamp('activated_at', { withTimezone: true }),
    updatedByUserId: text('updated_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check('away_mode_status_chk', sql`${t.status} IN ('off', 'on', 'restoring')`)],
);

// ---------- Type helpers -------------------------------------------------

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type Household = typeof households.$inferSelect;
export type Device = typeof devices.$inferSelect;
export type Camera = typeof cameras.$inferSelect;
export type Light = typeof lights.$inferSelect;
export type Thermostat = typeof thermostats.$inferSelect;
export type AcUnit = typeof acUnits.$inferSelect;
export type Vacuum = typeof vacuums.$inferSelect;
export type LitterBox = typeof litterBoxes.$inferSelect;
export type FamilyMember = typeof familyMembers.$inferSelect;
export type FamilyEvent = typeof familyEvents.$inferSelect;
export type FamilyCalendar = typeof familyCalendars.$inferSelect;
export type FamilyTask = typeof familyTasks.$inferSelect;
export type FamilyNote = typeof familyNotes.$inferSelect;
export type KioskDevice = typeof kioskDevices.$inferSelect;
export type CvPosting = typeof cvPostings.$inferSelect;
export type CvBankVersion = typeof cvBankVersions.$inferSelect;
export type Passkey = typeof passkeys.$inferSelect;
