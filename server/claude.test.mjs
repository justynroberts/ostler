import test from 'node:test';
import assert from 'node:assert/strict';
import { buildArgs, buildMcpConfig, extractServers, isValidName } from './claude.mjs';

const stdio = { name: 'dash0', config: { command: 'npx', args: ['-y', 'dash0-mcp'], env: { TOKEN: 'x' } } };
const http = { name: 'pagerduty', config: { type: 'http', url: 'https://mcp.pagerduty.com/mcp', headers: { Authorization: 'Token abc' } } };

test('mcp config keeps only what each transport needs', () => {
  const cfg = buildMcpConfig([stdio, http]);
  assert.deepEqual(cfg.mcpServers.dash0, { command: 'npx', args: ['-y', 'dash0-mcp'], env: { TOKEN: 'x' } });
  assert.equal(cfg.mcpServers.pagerduty.type, 'http');
  assert.equal(cfg.mcpServers.pagerduty.headers.Authorization, 'Token abc');
});

test('no servers still gives a strict, empty config', () => {
  assert.deepEqual(buildMcpConfig([]), { mcpServers: {} });
  const args = buildArgs({ configPath: '/tmp/x.json', servers: [], builtins: true });
  assert.ok(args.includes('--strict-mcp-config'));
  assert.ok(!args.includes('--allowedTools'));
});

test('enabled servers are pre-approved and the flag sits last', () => {
  const args = buildArgs({ configPath: '/tmp/x.json', servers: [stdio, http], sessionId: 'abc', model: 'sonnet', builtins: false });
  assert.deepEqual(args.slice(-3), ['--allowedTools', 'mcp__dash0', 'mcp__pagerduty']);
  assert.deepEqual(args.slice(args.indexOf('--resume'), args.indexOf('--resume') + 2), ['--resume', 'abc']);
  assert.deepEqual(args.slice(args.indexOf('--tools'), args.indexOf('--tools') + 2), ['--tools', '']);
});

test('bad names are refused', () => {
  assert.equal(isValidName('ok_name-1'), true);
  assert.equal(isValidName('no spaces'), false);
  assert.throws(() => buildMcpConfig([{ name: 'a b', config: { command: 'x' } }]));
});

test('extracts servers from ~/.claude.json style files', () => {
  const found = extractServers(
    { mcpServers: { a: { command: 'x' } }, projects: { '/p': { mcpServers: { 'b c': { url: 'https://e.test' } } } } },
    'claude.json',
  );
  assert.deepEqual(found.map((f) => f.name), ['a', 'b_c']);
});
