import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fetchIcs, IcalFetchError, isPublicAddress, normalizeCalendarUrl } from './ical-fetch.ts';

test('sólo las direcciones de Internet son públicas', () => {
  for (const address of [
    '0.0.0.0', '10.0.0.0', '100.64.0.1', '127.0.0.1', '169.254.169.254', '172.16.0.1', '172.31.255.255',
    '192.168.1.x', '224.0.0.1', '255.255.255.255',
    '::', '::1', 'fe80::1', 'fe80::1%eth0', 'fc00::1', 'fd12:3456::1', 'ff02::1', '64:ff9b::808:808',
    '::ffff:127.0.0.1', '::ffff:192.168.1.x', '::ffff:7f00:1', '2002:c0a8:010a::1', '2001:db8::1',
    'homeassistant', '',
  ]) {
    assert.equal(isPublicAddress(address), false, address);
  }
  for (const address of ['8.8.8.8', '93.184.216.34', '172.32.0.1', '100.63.0.1', '::ffff:8.8.8.8', '2a00:1450:4003::1']) {
    assert.equal(isPublicAddress(address), true, address);
  }
});

const codeOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    return error instanceof IcalFetchError ? error.code : 'otro';
  }
  return 'ok';
};

test('webcal pasa a https y lo demás se rechaza', () => {
  assert.equal(normalizeCalendarUrl(' webcal://example.com/a.ics ').href, 'https://example.com/a.ics');
  assert.equal(normalizeCalendarUrl('WEBCALS://example.com/a.ics#x').href, 'https://example.com/a.ics');
  for (const bad of ['', 'no es una url', 'http://example.com/a.ics', 'file:///etc/passwd', 'ftp://example.com/a', 'https://user:pw@example.com/a.ics', `https://example.com/${'a'.repeat(2001)}`]) {
    assert.equal(codeOf(() => normalizeCalendarUrl(bad)), 'invalid_url', bad.slice(0, 40));
  }
});

test('una IP interna escrita a pelo se rechaza, también disfrazada', () => {
  for (const bad of ['https://127.0.0.1/a', 'https://192.168.1.x/a', 'https://[::1]/a', 'https://2130706433/a', 'https://0x7f.1/a']) {
    assert.equal(codeOf(() => normalizeCalendarUrl(bad)), 'blocked_address', bad);
  }
});

test('un nombre que resuelve a la propia máquina no se descarga', async () => {
  await assert.rejects(fetchIcs('https://localhost/a.ics'), { code: 'blocked_address' });
});
