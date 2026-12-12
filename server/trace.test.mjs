// Tests for src/trace.ts, run directly: Node strips the types.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTraceBuilder, rows, summarise, toOtlp, toolParts } from '../src/trace.ts';

// A run shaped like real stream-json: start-up, a model call that asks for an
// MCP tool and a subagent, the subagent's own model call, results, an answer.
function sampleRun() {
  const t = 1_700_000_000_000;
  return [
    { type: 'ostler_start', ostler_ts: t, servers: ['pagerduty'] },
    { type: 'system', subtype: 'init', ostler_ts: t + 900, model: 'claude-opus-5-5', session_id: 'sess-1',
      mcp_servers: [{ name: 'pagerduty', status: 'connected' }, { name: 'slow', status: 'failed' }] },
    { type: 'user', isReplay: true, ostler_ts: t + 905, message: { content: [{ type: 'text', text: 'hi' }] } },
    { type: 'stream_event', ostler_ts: t + 1000, event: { type: 'message_start', message: { model: 'claude-opus-5-5', usage: { input_tokens: 1200 } } } },
    { type: 'stream_event', ostler_ts: t + 2400, event: { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 88 } } },
    { type: 'assistant', ostler_ts: t + 2450, message: { content: [
      { type: 'tool_use', id: 'tu_1', name: 'mcp__pagerduty__list_incidents', input: { limit: 5 } },
      { type: 'tool_use', id: 'tu_2', name: 'Task', input: { description: 'Dig in', subagent_type: 'general-purpose' } },
    ] } },
    { type: 'stream_event', ostler_ts: t + 2500, event: { type: 'message_stop' } },
    { type: 'stream_event', ostler_ts: t + 2600, parent_tool_use_id: 'tu_2', event: { type: 'message_start', message: { model: 'claude-haiku-5-5', usage: {} } } },
    { type: 'stream_event', ostler_ts: t + 3100, parent_tool_use_id: 'tu_2', event: { type: 'message_stop' } },
    { type: 'user', ostler_ts: t + 3300, message: { content: [{ type: 'tool_result', tool_use_id: 'tu_1', content: 'boom', is_error: true }] } },
    { type: 'user', ostler_ts: t + 3500, message: { content: [{ type: 'tool_result', tool_use_id: 'tu_2', content: [{ type: 'text', text: 'done' }] }] } },
    { type: 'stream_event', ostler_ts: t + 3600, event: { type: 'message_start', message: { model: 'claude-opus-5-5', usage: { input_tokens: 2000 } } } },
    { type: 'stream_event', ostler_ts: t + 4200, event: { type: 'message_stop' } },
    { type: 'result', ostler_ts: t + 4250, total_cost_usd: 0.0123, num_turns: 2, duration_ms: 4100 },
    { type: 'ostler_exit', ostler_ts: t + 4300, code: 0 },
  ];
}

function build(events) {
  const b = createTraceBuilder();
  for (const e of events) b.add(e);
  return b.build();
}

test('nothing to show before the run starts', () => {
  assert.equal(createTraceBuilder().build(), null);
});

test('builds run, start-up, model and tool spans with real durations', () => {
  const trace = build(sampleRun());
  const byId = Object.fromEntries(trace.spans.map((s) => [s.id, s]));
  assert.equal(trace.end - trace.start, 4300);
  assert.equal(byId.startup.end - byId.startup.start, 900);
  assert.match(byId.startup.error, /slow \(failed\)/);
  assert.equal(byId['model-1'].end - byId['model-1'].start, 1500);
  assert.equal(byId['model-1'].attrs['gen_ai.usage.output_tokens'], 88);
  assert.deepEqual(byId['model-1'].attrs['gen_ai.response.finish_reasons'], ['tool_use']);
  assert.equal(byId.tu_1.attrs['mcp.server.name'], 'pagerduty');
  assert.equal(byId.tu_1.name, 'execute_tool list_incidents');
  assert.equal(byId.tu_1.error, 'boom');
  assert.equal(byId.tu_2.kind, 'agent');
  assert.equal(byId.run.attrs['ostler.cost_usd'], 0.0123);
  assert.equal(byId.run.attrs['gen_ai.conversation.id'], 'sess-1');
});

test('subagent model calls nest under the Task call', () => {
  const trace = build(sampleRun());
  const order = rows(trace).map((r) => `${r.depth}:${r.span.id}`);
  assert.deepEqual(order, ['0:run', '1:startup', '1:model-1', '1:tu_1', '1:tu_2', '2:model-2', '1:model-3']);
});

test('a run cut off mid-tool leaves that span open to the end', () => {
  const events = sampleRun().slice(0, 7);
  const trace = build(events);
  const tool = trace.spans.find((s) => s.id === 'tu_1');
  assert.equal(tool.open, true);
  assert.equal(tool.end, trace.end);
  assert.equal(trace.spans.find((s) => s.id === 'run').open, true);
});

test('summary counts calls and failures', () => {
  assert.equal(summarise(build(sampleRun())), '4.30s, 3 model calls, 1 tool call, 1 subagent, 1 failed');
});

test('OTLP/JSON has hex ids, parent links, nanosecond times and error status', () => {
  const trace = build(sampleRun());
  const out = toOtlp(trace, { version: '0.2.0' });
  const spans = out.resourceSpans[0].scopeSpans[0].spans;
  assert.equal(spans.length, trace.spans.length);
  assert.match(spans[0].traceId, /^[0-9a-f]{32}$/);
  const byName = Object.fromEntries(spans.map((s) => [s.name, s]));
  const run = byName['invoke_agent claude'];
  assert.match(run.spanId, /^[0-9a-f]{16}$/);
  assert.equal(run.parentSpanId, undefined);
  assert.equal(run.startTimeUnixNano, '1700000000000000000');
  assert.equal(run.events.length, 1);
  const tool = byName['execute_tool list_incidents'];
  assert.equal(tool.parentSpanId, run.spanId);
  assert.equal(tool.status.code, 2);
  const sub = byName['chat claude-haiku-5-5'];
  assert.equal(sub.parentSpanId, byName['invoke_agent general-purpose'].spanId);
  assert.equal(sub.kind, 3);
  const cost = run.attributes.find((a) => a.key === 'ostler.cost_usd');
  assert.deepEqual(cost.value, { doubleValue: 0.0123 });
  const first = spans.find((s) => s.name === 'chat claude-opus-5-5');
  const tokens = first.attributes.find((a) => a.key === 'gen_ai.usage.input_tokens');
  assert.deepEqual(tokens.value, { intValue: '1200' });
  assert.equal(out.resourceSpans[0].resource.attributes[0].value.stringValue, 'ostler');
});

test('a model call starts when the request went out, not at its first token', () => {
  const t = 1_000;
  const trace = build([
    { type: 'ostler_start', ostler_ts: t },
    { type: 'system', subtype: 'status', status: 'requesting', ostler_ts: t + 100 },
    { type: 'stream_event', ostler_ts: t + 1100, event: { type: 'message_start', message: { model: 'm' } } },
    { type: 'stream_event', ostler_ts: t + 1500, event: { type: 'message_stop' } },
    { type: 'ostler_exit', ostler_ts: t + 1600, code: 0 },
  ]);
  const model = trace.spans.find((s) => s.kind === 'model');
  assert.equal(model.start, t + 100);
  assert.equal(model.attrs['ostler.time_to_first_token_ms'], 1000);
});

// Newer Claude Code runs agents in the background: the Agent call answers at
// once, the work ends with a task notification, and the subagent streams no
// events, so its model calls are inferred from its messages.
test('a background agent spans its real work, with inferred model calls inside', () => {
  const t = 1_000;
  const trace = build([
    { type: 'ostler_start', ostler_ts: t },
    { type: 'assistant', ostler_ts: t + 100, message: { content: [{ type: 'tool_use', id: 'ag', name: 'Agent', input: { subagent_type: 'general-purpose' } }] } },
    { type: 'system', subtype: 'task_started', tool_use_id: 'ag', is_backgrounded: true, ostler_ts: t + 200 },
    { type: 'user', ostler_ts: t + 300, message: { content: [{ type: 'tool_result', tool_use_id: 'ag', content: 'Async agent launched' }] } },
    { type: 'assistant', parent_tool_use_id: 'ag', ostler_ts: t + 1300, message: { id: 'msg1', model: 'h', content: [{ type: 'tool_use', id: 'b1', name: 'Bash', input: {} }] } },
    { type: 'user', parent_tool_use_id: 'ag', ostler_ts: t + 2000, message: { content: [{ type: 'tool_result', tool_use_id: 'b1', content: 'ok' }] } },
    { type: 'assistant', parent_tool_use_id: 'ag', ostler_ts: t + 2600, message: { id: 'msg2', model: 'h', content: [{ type: 'text', text: '70' }] } },
    { type: 'system', subtype: 'task_notification', tool_use_id: 'ag', status: 'completed', ostler_ts: t + 2700 },
    { type: 'ostler_exit', ostler_ts: t + 3000, code: 0 },
  ]);
  const byId = Object.fromEntries(trace.spans.map((s) => [s.id, s]));
  assert.equal(byId.ag.end, t + 2700);
  assert.equal(byId.ag.open, false);
  assert.equal(byId.ag.attrs['ostler.launched_in_ms'], 200);
  const inner = rows(trace).filter((r) => r.depth === 2).map((r) => [r.span.kind, r.span.start - t, r.span.end - t]);
  assert.deepEqual(inner, [
    ['model', 100, 1300],
    ['tool', 1300, 2000],
    ['model', 2000, 2600],
  ]);
});

test('a failed background agent is marked as an error', () => {
  const trace = build([
    { type: 'ostler_start', ostler_ts: 0 },
    { type: 'assistant', ostler_ts: 10, message: { content: [{ type: 'tool_use', id: 'ag', name: 'Agent', input: {} }] } },
    { type: 'system', subtype: 'task_started', tool_use_id: 'ag', ostler_ts: 20 },
    { type: 'system', subtype: 'task_notification', tool_use_id: 'ag', status: 'failed', ostler_ts: 90 },
    { type: 'ostler_exit', ostler_ts: 100, code: 0 },
  ]);
  assert.match(trace.spans.find((s) => s.id === 'ag').error, /failed/);
});

test('two answers in one run: cost is the latest total, turns and tokens add up', () => {
  const trace = build([
    { type: 'ostler_start', ostler_ts: 0 },
    { type: 'result', ostler_ts: 50, total_cost_usd: 0.0115, num_turns: 3, duration_ms: 40, duration_api_ms: 30, usage: { output_tokens: 550 } },
    { type: 'result', ostler_ts: 90, total_cost_usd: 0.0125, num_turns: 1, duration_ms: 10, duration_api_ms: 38, usage: { output_tokens: 14 } },
    { type: 'ostler_exit', ostler_ts: 100, code: 0 },
  ]);
  const run = trace.spans.find((s) => s.kind === 'run').attrs;
  assert.equal(run['ostler.cost_usd'], 0.0125);
  assert.equal(run['ostler.claude_api_duration_ms'], 38);
  assert.equal(run['ostler.turns'], 4);
  assert.equal(run['ostler.claude_duration_ms'], 50);
  assert.equal(run['gen_ai.usage.output_tokens'], 564);
  assert.equal(run['ostler.answers'], 2);
  assert.deepEqual(trace.marks.map((m) => m.label), ['Answer finished', 'Answer 2 finished']);
});

test('tool names split into server and tool', () => {
  assert.deepEqual(toolParts('mcp__a__b__c'), { server: 'a', tool: 'b__c' });
  assert.deepEqual(toolParts('Read'), { server: '', tool: 'Read' });
});
