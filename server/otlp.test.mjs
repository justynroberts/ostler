import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanOtlp, parseHeaders, publicOtlp, sendTraces, tracesUrl } from './otlp.mjs';

test('a bare collector address gets /v1/traces; a full path is kept', () => {
  assert.equal(tracesUrl('http://localhost:4318'), 'http://localhost:4318/v1/traces');
  assert.equal(tracesUrl('https://ingress.example.com/'), 'https://ingress.example.com/v1/traces');
  assert.equal(tracesUrl('https://x.example.com/otlp/v1/traces'), 'https://x.example.com/otlp/v1/traces');
  assert.throws(() => tracesUrl('ftp://x'), /http/);
});

test('header lines parse, and "(saved)" keeps the stored value', () => {
  const existing = { Authorization: 'Bearer secret' };
  assert.deepEqual(parseHeaders('authorization: (saved)\nDash0-Dataset: demo', existing), {
    Authorization: 'Bearer secret',
    'Dash0-Dataset': 'demo',
  });
  assert.deepEqual(parseHeaders('Gone: (saved)', existing), {});
  assert.throws(() => parseHeaders('no colon here'), /Name: value/);
});

test('the browser sees header names only', () => {
  const stored = cleanOtlp({ endpoint: 'http://localhost:4318', headers: 'Authorization: Bearer secret', auto: true });
  const shown = publicOtlp(stored);
  assert.equal(shown.headers, 'Authorization: (saved)');
  assert.ok(!JSON.stringify(shown).includes('secret'));
  assert.equal(cleanOtlp({ endpoint: '', auto: true }).auto, false);
});

test('sending posts JSON with the stored headers and reports rejections', async () => {
  let seen;
  const ok = async (url, init) => {
    seen = { url, init };
    return new Response('{}', { status: 200 });
  };
  const payload = { resourceSpans: [{ scopeSpans: [{ spans: [{}, {}] }] }] };
  const result = await sendTraces({ endpoint: 'http://c:4318', headers: { Authorization: 'Bearer t' } }, payload, ok);
  assert.equal(result.spans, 2);
  assert.equal(seen.url, 'http://c:4318/v1/traces');
  assert.equal(seen.init.headers.Authorization, 'Bearer t');

  const partial = async () => new Response(JSON.stringify({ partialSuccess: { rejectedSpans: 1 } }), { status: 200 });
  await assert.rejects(sendTraces({ endpoint: 'http://c' }, payload, partial), /rejected 1 span/);
  const denied = async () => new Response('bad token', { status: 401 });
  await assert.rejects(sendTraces({ endpoint: 'http://c' }, payload, denied), /401: bad token/);
});
