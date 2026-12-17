/**
 * Email semilla del super admin de la plataforma (ver `super-admin.ts`).
 *
 * Módulo hoja, sin base de datos ni next-auth: así lo pueden importar los
 * procesos que arrancan con `instrumentation.ts` (los avisos push) sin arrastrar
 * la autenticación a ese grafo.
 */
export const SUPER_ADMIN_EMAIL = 'user@example.com';
