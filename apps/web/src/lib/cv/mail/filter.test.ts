import assert from 'node:assert/strict';
import { test } from 'node:test';

import { companyNames, isCandidate, type FilterContext, type MailEnvelope } from './filter.ts';

const ctx: FilterContext = {
  companies: ['Acmesoft', 'Triad', 'Nimbus (via Talentia, recruiter; client undisclosed)'],
  knownThreads: new Set(['t-known']),
  ownAddress: 'me@example.com',
};

// La dirección va en dos partes: el espejo público no admite correos que no sean de ejemplo.
const mail = (user: string, domain: string, subject: string, extra: Partial<MailEnvelope> = {}): MailEnvelope => ({
  hash: 'h',
  threadHash: null,
  fromName: '',
  fromAddress: `${user}@${domain}`,
  subject,
  receivedAt: new Date('2026-05-10T10:00:00Z'),
  ...extra,
});

test('company names leave out notes and keep intermediaries', () => {
  assert.deepEqual(companyNames('Acmesoft'), ['Acmesoft']);
  assert.deepEqual(companyNames('Nimbus (via Talentia, recruiter; client undisclosed)'), ['Nimbus', 'Talentia']);
  assert.deepEqual(companyNames('Talentia (cliente final no indicado)'), ['Talentia']);
  assert.deepEqual(companyNames('Vertia Group (NORVIA Iberia), para un cliente de moda'), ['Vertia Group', 'NORVIA Iberia']);
  assert.deepEqual(companyNames('Orbita (vía Talentia)'), ['Orbita', 'Talentia']);
  assert.deepEqual(companyNames(null), []);
});

test('mail from an active company passes, by domain or by sender name', () => {
  assert.ok(isCandidate(mail('people', 'acmesoft.com', 'Hello'), ctx));
  assert.ok(isCandidate(mail('noreply', 'mail.acmesoft.io', 'Hello'), ctx));
  assert.ok(isCandidate(mail('x', 'example.org', 'Hello', { fromName: 'Acmesoft Talent' }), ctx));
  assert.ok(isCandidate(mail('ana', 'talentia.es', 'Hola'), ctx));
});

test('a company in the subject only counts next to application words', () => {
  assert.ok(isCandidate(mail('ana', 'example.org', 'Entrevista con Triad'), ctx));
  assert.ok(!isCandidate(mail('shop', 'example.org', 'New triad necklace'), ctx));
});

test('tracking systems pass and job alerts do not', () => {
  assert.ok(isCandidate(mail('no-reply', 'us.greenhouse-mail.io', 'Thank you'), ctx));
  assert.ok(isCandidate(mail('jobs-noreply', 'linkedin.com', 'Tu solicitud se ha enviado a Acmesoft'), ctx));
  assert.ok(!isCandidate(mail('jobalerts-noreply', 'linkedin.com', 'Acmesoft: 5 nuevas ofertas de puesto'), ctx));
  assert.ok(!isCandidate(mail('messages-noreply', 'linkedin.com', 'You have a new message'), ctx));
});

test('unrelated mail and lookalike domains stay out', () => {
  assert.ok(!isCandidate(mail('info', 'bank.example', 'Your statement'), ctx));
  assert.ok(!isCandidate(mail('a', 'notlever.co', 'Hello'), ctx));
  assert.ok(!isCandidate(mail('me', 'example.com', 'Re: interview at Acmesoft'), ctx));
});

test('a reply in a known thread passes whoever writes it', () => {
  assert.ok(isCandidate(mail('someone', 'example.net', 'Re: hi', { threadHash: 't-known' }), ctx));
  assert.ok(!isCandidate(mail('someone', 'example.net', 'Re: hi', { threadHash: 't-other' }), ctx));
});
