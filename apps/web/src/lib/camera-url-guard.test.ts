import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CAMERA_URL_MASK,
  HTTP_CAMERA_SCHEMES,
  STREAM_CAMERA_SCHEMES,
  checkCameraUrl,
  isAllowedCameraIp,
  maskCameraUrl,
  restoreMaskedPassword,
} from './camera-url-guard.ts';

// Fuera de un contenedor no hay subredes propias; los tests lo fijan igual.
const http = { schemes: HTTP_CAMERA_SCHEMES, ownSubnets: [] };
const stream = { schemes: STREAM_CAMERA_SCHEMES, ownSubnets: [] };

test('acepta cámaras de la LAN en 10/8 y 192.168/16', () => {
  for (const url of [
    'http://192.168.1.x:8080/cgi-bin/snapshot.sh',
    'https://192.168.1.x/snap.jpg',
    'http://10.0.0.0/onvif/device_service',
  ]) {
    const r = checkCameraUrl(url, http);
    assert.equal(r.ok, true, url);
  }
  const rtsp = checkCameraUrl('rtsp://admin:s3cret%40x@192.168.1.x:554/ch0_0.h264', stream);
  assert.deepEqual(rtsp, { ok: true, url: 'rtsp://admin:s3cret%40x@192.168.1.x:554/ch0_0.h264' });
});

test('rechaza direcciones fuera de la LAN de las cámaras', () => {
  const refused: [string, string][] = [
    ['http://172.16.0.0/', 'range'],
    ['http://172.16.0.0:1984/api/streams', 'range'],
    ['http://127.0.0.1/', 'range'],
    ['http://127.8.8.8/', 'range'],
    ['http://0.0.0.0/', 'range'],
    ['http://169.254.169.254/latest/meta-data', 'range'],
    ['http://224.0.0.1/', 'range'],
    ['http://8.8.8.8/', 'range'],
    ['http://192.169.1.1/', 'range'],
    ['http://localhost:3000/', 'host'],
    ['http://go2rtc:1984/api/streams', 'host'],
    ['http://camera.lan/snap.jpg', 'host'],
    ['http://[::1]/', 'host'],
    ['http://[::ffff:127.0.0.1]/', 'host'],
    ['http://[::ffff:192.168.1.x]/', 'host'],
    ['http://0x7f000001/', 'range'],
    ['http://2130706433/', 'range'],
    ['http://0x7f.1/', 'range'],
    ['rtsp://0x7f000001/', 'host'],
    ['rtsp://2130706433/', 'host'],
    ['rtsp://010.0.0.1/', 'host'],
  ];
  for (const [url, reason] of refused) {
    assert.deepEqual(checkCameraUrl(url, stream), { ok: false, reason }, url);
  }
});

test('rechaza esquemas que no son de cámara', () => {
  for (const url of [
    'file:///etc/passwd',
    'exec:/bin/sh',
    'gopher://192.168.1.x/',
    'ftp://192.168.1.x/',
    'ws://192.168.1.x/',
  ]) {
    assert.deepEqual(checkCameraUrl(url, stream), { ok: false, reason: 'scheme' }, url);
  }
  // El snapshot no admite RTSP.
  assert.deepEqual(checkCameraUrl('rtsp://192.168.1.x/', http), { ok: false, reason: 'scheme' });
});

test('rechaza opciones de go2rtc colgadas de la URL y espacios', () => {
  for (const url of [
    'rtsp://192.168.1.x/live#raw=-f lavfi -i testsrc',
    'rtsp://192.168.1.x/live#input=exec',
    'rtsp://192.168.1.x/live#',
    'rtsp://192.168.1.x/li ve',
    ' rtsp://192.168.1.x/live',
    'rtsp://192.168.1.x/live\n',
    'rtsp://192.168.1.x/live\u0000',
    '',
  ]) {
    assert.deepEqual(checkCameraUrl(url, stream), { ok: false, reason: 'characters' }, JSON.stringify(url));
  }
  assert.deepEqual(checkCameraUrl('not a url', stream), { ok: false, reason: 'characters' });
  assert.deepEqual(checkCameraUrl('192.168.1.x', stream), { ok: false, reason: 'invalid' });
});

test('dentro del contenedor rechaza las subredes propias', () => {
  // Docker con una red en 192.168.1.x/20.
  const own = [{ network: (192 << 24 >>> 0) + (168 << 16) + (16 << 8), mask: 0xfffff000 }];
  assert.deepEqual(
    checkCameraUrl('http://192.168.1.x/', { schemes: HTTP_CAMERA_SCHEMES, ownSubnets: own }),
    { ok: false, reason: 'own-subnet' },
  );
  assert.equal(
    checkCameraUrl('http://192.168.1.x/', { schemes: HTTP_CAMERA_SCHEMES, ownSubnets: own }).ok,
    true,
  );
  assert.equal(isAllowedCameraIp('192.168.1.x', own), false);
  assert.equal(isAllowedCameraIp('192.168.1.x', own), true);
});

test('isAllowedCameraIp solo admite IPv4 literales de la LAN', () => {
  assert.equal(isAllowedCameraIp('192.168.1.x', []), true);
  assert.equal(isAllowedCameraIp('10.0.0.0', []), true);
  assert.equal(isAllowedCameraIp('172.16.0.0', []), false);
  assert.equal(isAllowedCameraIp('127.0.0.1', []), false);
  assert.equal(isAllowedCameraIp('go2rtc', []), false);
  assert.equal(isAllowedCameraIp('192.168.1.x', []), false);
});

test('la máscara oculta contraseña y parámetros con credenciales', () => {
  const masked = maskCameraUrl(
    'http://admin:s3cret@192.168.1.x:8080/cgi-bin/snap.cgi?user=admin&pwd=s3cret&chn=1&Token=abc',
  );
  assert.equal(
    masked,
    `http://admin:${CAMERA_URL_MASK}@192.168.1.x:8080/cgi-bin/snap.cgi?user=admin&pwd=${CAMERA_URL_MASK}&chn=1&Token=${CAMERA_URL_MASK}`,
  );
  assert.ok(!masked.includes('s3cret'));
  assert.ok(!masked.includes('abc'));
  // Sin credenciales no cambia nada.
  assert.equal(maskCameraUrl('http://192.168.1.x/snap.jpg'), 'http://192.168.1.x/snap.jpg');
  // RTSP con contraseña.
  assert.equal(
    maskCameraUrl('rtsp://root:s3cret%40x@192.168.1.x:554/ch0'),
    `rtsp://root:${CAMERA_URL_MASK}@192.168.1.x:554/ch0`,
  );
  assert.equal(maskCameraUrl('::nope::'), '');
});

test('guardar con la máscara conserva la contraseña guardada', () => {
  const stored = 'rtsp://root:s3cret%40x@192.168.1.x:554/ch0?pass=xyz&x=1';
  const masked = maskCameraUrl(stored);
  assert.ok(!masked.includes('s3cret%40x') && !masked.includes('xyz'));
  assert.deepEqual(restoreMaskedPassword(masked, stored), { ok: true, url: stored });

  // Cambiar la ruta y el usuario con la misma cámara mantiene la contraseña.
  const edited = masked.replace('/ch0', '/ch1').replace('root:', 'admin:');
  assert.deepEqual(restoreMaskedPassword(edited, stored), {
    ok: true,
    url: 'rtsp://admin:s3cret%40x@192.168.1.x:554/ch1?pass=xyz&x=1',
  });
});

test('una URL sin máscara se guarda tal cual', () => {
  assert.deepEqual(
    restoreMaskedPassword('rtsp://root:s3cret-nueva@192.168.1.x:554/ch0', 'rtsp://root:s3cret-vieja@192.168.1.x/ch0'),
    { ok: true, url: 'rtsp://root:s3cret-nueva@192.168.1.x:554/ch0' },
  );
});

test('la contraseña guardada no viaja a otro host, puerto o esquema', () => {
  const stored = 'rtsp://root:s3cret@192.168.1.x:554/ch0';
  const masked = maskCameraUrl(stored);
  assert.deepEqual(restoreMaskedPassword(masked.replace('192.168.1.x', '192.168.1.x'), stored), { ok: false });
  assert.deepEqual(restoreMaskedPassword(masked.replace(':554', ':8554'), stored), { ok: false });
  assert.deepEqual(restoreMaskedPassword(masked.replace('rtsp://', 'http://'), stored), { ok: false });
  // Sin URL guardada no hay nada que restaurar.
  assert.deepEqual(restoreMaskedPassword(masked, null), { ok: false });
  // La máscara fuera de su sitio tampoco se restaura.
  assert.deepEqual(
    restoreMaskedPassword(`rtsp://192.168.1.x:554/${CAMERA_URL_MASK}`, stored),
    { ok: false },
  );
});
