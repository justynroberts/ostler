import test from 'node:test';
import assert from 'node:assert/strict';
import { isSecretName, maskConfig, restoreConfig, SAVED } from './secrets.mjs';

test('secret-looking names are recognised, plain settings are not', () => {
  for (const n of ['PAGERDUTY_USER_API_KEY', 'GITHUB_TOKEN', 'Authorization', 'X-API-Key', 'DB_PASSWORD', 'CLIENT_SECRET']) assert.ok(isSecretName(n), n);
  for (const n of ['REGION', 'LOG_LEVEL', 'PAGERDUTY_API_HOST', 'Accept']) assert.ok(!isSecretName(n), n);
});

test('the browser sees secrets as (saved), and saving that back restores them', () => {
  const stored = { command: 'uvx', args: ['pagerduty-mcp'], env: { PAGERDUTY_USER_API_KEY: 'u+abc', REGION: 'eu', EMPTY_TOKEN: '' } };
  const shown = maskConfig(stored);
  assert.deepEqual(shown.env, { PAGERDUTY_USER_API_KEY: SAVED, REGION: 'eu', EMPTY_TOKEN: '' });
  assert.equal(stored.env.PAGERDUTY_USER_API_KEY, 'u+abc', 'masking does not touch the stored copy');
  assert.deepEqual(restoreConfig({ ...shown, env: { ...shown.env, REGION: 'us' } }, stored).env, { PAGERDUTY_USER_API_KEY: 'u+abc', REGION: 'us', EMPTY_TOKEN: '' });
  assert.equal(restoreConfig({ ...shown, env: { PAGERDUTY_USER_API_KEY: 'new' } }, stored).env.PAGERDUTY_USER_API_KEY, 'new');
});

test('a header token only follows the server while it stays on the same host', () => {
  const stored = { type: 'http', url: 'https://mcp.example.com/mcp', headers: { Authorization: 'Bearer t0k' } };
  const shown = maskConfig(stored);
  assert.equal(shown.headers.Authorization, SAVED);
  assert.equal(restoreConfig({ ...shown, url: 'https://mcp.example.com/v2/mcp' }, stored).headers.Authorization, 'Bearer t0k');
  assert.deepEqual(restoreConfig({ ...shown, url: 'https://evil.example.net/mcp' }, stored).headers, {});
});

test('(saved) with nothing behind it, as after an import, is dropped rather than kept as text', () => {
  assert.deepEqual(restoreConfig({ command: 'x', env: { API_KEY: SAVED, MODE: 'a' } }, undefined).env, { MODE: 'a' });
});
