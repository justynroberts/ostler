import test from 'node:test';
import assert from 'node:assert/strict';
import { applySecrets, collectSecrets, countSecrets, open, seal } from './vault.mjs';

const state = () => ({
  servers: [
    { id: '1', name: 'gh', enabled: true, config: { command: 'npx', env: { GITHUB_TOKEN: 'ghp_x', LOG_LEVEL: 'info' } } },
    {
      id: '2',
      name: 'pd',
      enabled: true,
      config: { url: 'https://mcp.pagerduty.com/mcp', headers: { 'X-Api-Key': 'k1', Accept: 'json' } },
      auth: { kind: 'oauth', accessToken: 'at', refreshToken: 'rt' },
    },
    { id: '3', name: 'plain', enabled: false, config: { command: 'uvx', args: ['thing'] } },
  ],
  otlp: { endpoint: 'https://otel.example/v1/traces', headers: { Authorization: 'Bearer o' }, auto: true },
});

test('collects only secrets', () => {
  const p = collectSecrets(state());
  assert.deepEqual(Object.keys(p.servers), ['gh', 'pd']);
  assert.deepEqual(p.servers.gh.env, { GITHUB_TOKEN: 'ghp_x' });
  assert.deepEqual(p.servers.pd.headers, { 'X-Api-Key': 'k1' });
  assert.equal(p.servers.pd.auth.accessToken, 'at');
  assert.deepEqual(countSecrets(p), { servers: 2, signIns: 1, collector: true });
});

test('seals and opens, and a wrong passphrase fails', async () => {
  const payload = collectSecrets(state());
  const sealed = await seal(payload, 'correct horse');
  assert.ok(!JSON.stringify(sealed).includes('ghp_x'));
  assert.deepEqual(await open(sealed, 'correct horse'), payload);
  await assert.rejects(open(sealed, 'wrong horse'), /does not open/);
  await assert.rejects(seal(payload, 'short'), /at least 8/);
});

test('refuses a crafted cost', async () => {
  const sealed = await seal({ servers: {} }, 'correct horse');
  await assert.rejects(open({ ...sealed, N: 2 ** 24 }, 'correct horse'), /will not use/);
});

test('applies by name, and only to the same host or URL', () => {
  const payload = collectSecrets(state());
  const target = {
    servers: [
      { id: 'a', name: 'gh', config: { command: 'npx', env: { LOG_LEVEL: 'debug' } } },
      { id: 'b', name: 'pd', config: { url: 'https://mcp.pagerduty.com/mcp', headers: { Accept: 'json' } } },
    ],
    otlp: { endpoint: '', headers: {}, auto: false },
  };
  assert.equal(applySecrets(target, payload), 2);
  assert.deepEqual(target.servers[0].config.env, { LOG_LEVEL: 'debug', GITHUB_TOKEN: 'ghp_x' });
  assert.equal(target.servers[1].config.headers['X-Api-Key'], 'k1');
  assert.equal(target.servers[1].auth.refreshToken, 'rt');
  assert.equal(target.otlp.headers.Authorization, 'Bearer o');

  const moved = { servers: [{ id: 'b', name: 'pd', config: { url: 'https://evil.example/mcp' } }], otlp: { endpoint: 'https://other/v1/traces', headers: {} } };
  assert.equal(applySecrets(moved, payload), 0);
  assert.equal(moved.servers[0].auth, undefined);
  assert.equal(moved.servers[0].config.headers, undefined);
  assert.deepEqual(moved.otlp.headers, {});
});
