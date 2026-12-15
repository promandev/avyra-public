/**
 * Lo que ve el navegador en lugar de la contraseña de una cámara. Seguro dentro
 * de una URL. Vive aparte de `camera-url-guard.ts` (que usa `node:fs`) para que
 * el formulario de edición, que corre en el cliente, pueda reconocerlo.
 */
export const CAMERA_URL_MASK = '__keep__';
