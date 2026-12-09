import test from 'node:test';
import assert from 'node:assert/strict';
import { buildArgs, buildMcpConfig, extractServers, isValidName, runTracker, userMessage } from './claude.mjs';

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

test('a run takes its messages as stream-json so more can be added', () => {
  const args = buildArgs({ configPath: '/tmp/x.json', servers: [], builtins: true });
  assert.deepEqual(args.slice(args.indexOf('--input-format'), args.indexOf('--input-format') + 2), ['--input-format', 'stream-json']);
  assert.ok(args.includes('--replay-user-messages'));
  assert.deepEqual(JSON.parse(userMessage('hi')), { type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'hi' }] } });
});

test('a run ends on a result only when every message has been taken in', () => {
  const replay = { type: 'user', isReplay: true };
  const toolResult = { type: 'user', message: { content: [{ type: 'tool_result' }] } };

  const plain = runTracker();
  plain.sent();
  assert.equal(plain.saw(replay), false);
  assert.equal(plain.saw({ type: 'result' }), true);

  // Added mid-run and read at a tool boundary: still one result, and it ends the run.
  const steered = runTracker();
  steered.sent();
  steered.saw(replay);
  steered.sent();
  assert.equal(steered.saw(toolResult), false);
  steered.saw(replay);
  assert.equal(steered.saw({ type: 'result' }), true);

  // Added too late for the turn: the first result must not end the run.
  const late = runTracker();
  late.sent();
  late.saw(replay);
  late.sent();
  assert.equal(late.saw({ type: 'result' }), false);
  late.saw(replay);
  assert.equal(late.saw({ type: 'result' }), true);
});
