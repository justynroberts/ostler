// MIT License - Copyright (c) fintonlabs.com
//
// Turns one run's stream-json events into a trace: a span for the whole run,
// one for start-up and MCP connect, one per model call and one per tool call,
// with subagent work nested under the Task call that started it. The backend
// stamps every event with `ostler_ts` as it arrives, because claude's events
// carry no times of their own.
//
// No imports beyond types: the tests run this file directly under Node.

export type SpanKind = 'run' | 'startup' | 'model' | 'tool' | 'agent';
export type AttrValue = string | number | boolean | string[];

export interface Span {
  id: string;
  /** 16 hex characters, the OTLP span id. */
  hex: string;
  parentId?: string;
  kind: SpanKind;
  /** OTLP span name, following the GenAI semantic conventions where one applies. */
  name: string;
  start: number;
  end: number;
  /** No end was seen: the run stopped or was cut off while this was going. */
  open?: boolean;
  error?: string;
  attrs: Record<string, AttrValue>;
}

export interface Mark {
  at: number;
  label: string;
}

export interface Trace {
  /** 32 hex characters, the OTLP trace id. */
  id: string;
  start: number;
  end: number;
  spans: Span[];
  marks: Mark[];
}

/** Tool names that start a subagent. Its own model and tool calls nest under it. */
const AGENT_TOOLS = new Set(['Task', 'Agent']);

function hex(bytes: number): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** mcp__pagerduty__list_incidents -> { server: 'pagerduty', tool: 'list_incidents' }; built-ins have no server. */
export function toolParts(name: string): { server: string; tool: string } {
  if (name.startsWith('mcp__')) {
    const parts = name.split('__');
    return { server: parts[1] || '', tool: parts.slice(2).join('__') || name };
  }
  return { server: '', tool: name };
}

function size(value: unknown): number {
  if (value == null) return 0;
  return typeof value === 'string' ? value.length : (JSON.stringify(value) || '').length;
}

function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((c) => (c && typeof c.text === 'string' ? c.text : '')).join('\n');
  return '';
}

export interface TraceBuilder {
  add(event: Record<string, any>): void;
  /** The trace so far. Null until the run has started. */
  build(): Trace | null;
}

export function createTraceBuilder(): TraceBuilder {
  const traceId = hex(16);
  const spans = new Map<string, Span>();
  const marks: Mark[] = [];
  /** The model call in progress, per agent ('' is the main conversation). */
  const openModel = new Map<string, Span>();
  let runStart: number | null = null;
  let runEnd: number | null = null;
  let last = 0;
  let models = 0;
  let replays = 0;
  let results = 0;
  /** When the main conversation last sent a request: the model call starts there, not at its first token. */
  let requested: number | null = null;
  /** Per subagent: when it last handed something to its model (start, or a tool result). */
  const agentReady = new Map<string, number>();
  /** Per subagent: the model call its latest message belongs to. */
  const agentModel = new Map<string, { messageId: string; span: Span }>();
  /** Background agents: their tool call returns at once; the work ends with a task notification. */
  const background = new Set<string>();

  const span = (id: string, init: Omit<Span, 'id' | 'hex' | 'end' | 'attrs'> & { attrs?: Span['attrs'] }): Span => {
    const s: Span = { id, hex: hex(8), end: init.start, open: true, attrs: {}, ...init };
    spans.set(id, s);
    return s;
  };
  const close = (s: Span, at: number) => {
    s.end = Math.max(s.start, at);
    s.open = false;
  };

  function add(ev: Record<string, any>) {
    const at = typeof ev.ostler_ts === 'number' ? ev.ostler_ts : Date.now();
    last = Math.max(last, at);

    switch (ev.type) {
      case 'ostler_start': {
        runStart = at;
        const servers: string[] = Array.isArray(ev.servers) ? ev.servers : [];
        span('run', {
          kind: 'run',
          name: 'invoke_agent claude',
          start: at,
          attrs: {
            'gen_ai.operation.name': 'invoke_agent',
            'gen_ai.agent.name': 'claude',
            'gen_ai.provider.name': 'anthropic',
            'ostler.mcp_servers': servers,
          },
        });
        break;
      }

      case 'system': {
        if (ev.subtype === 'status' && ev.status === 'requesting') {
          requested = at;
          break;
        }
        if (ev.subtype === 'task_started' && ev.tool_use_id) {
          const s = spans.get(ev.tool_use_id);
          if (s && ev.is_backgrounded !== false) {
            background.add(ev.tool_use_id);
            s.attrs['ostler.background'] = true;
          }
          break;
        }
        if (ev.subtype === 'task_notification' && ev.tool_use_id) {
          const s = spans.get(ev.tool_use_id);
          if (s && background.has(ev.tool_use_id)) {
            close(s, at);
            if (ev.status && ev.status !== 'completed') s.error = `The agent ended: ${ev.status}`;
          }
          break;
        }
        if (ev.subtype !== 'init' || spans.has('startup')) break;
        const run = spans.get('run');
        const startup = span('startup', {
          kind: 'startup',
          parentId: 'run',
          name: 'start and connect MCP servers',
          start: runStart ?? at,
        });
        close(startup, at);
        const failed: string[] = [];
        for (const m of Array.isArray(ev.mcp_servers) ? ev.mcp_servers : []) {
          if (!m?.name) continue;
          startup.attrs[`mcp.server.${m.name}.status`] = String(m.status);
          if (m.status !== 'connected') failed.push(`${m.name} (${m.status})`);
        }
        if (failed.length) startup.error = `Not connected: ${failed.join(', ')}`;
        if (ev.claude_code_version) startup.attrs['ostler.claude_version'] = String(ev.claude_code_version);
        if (ev.permissionMode) startup.attrs['ostler.permission_mode'] = String(ev.permissionMode);
        if (run) {
          if (ev.model) run.attrs['gen_ai.request.model'] = String(ev.model);
          if (ev.session_id) run.attrs['gen_ai.conversation.id'] = String(ev.session_id);
        }
        break;
      }

      case 'stream_event': {
        const e = ev.event || {};
        const key: string = ev.parent_tool_use_id || '';
        if (e.type === 'message_start') {
          const previous = openModel.get(key);
          if (previous?.open) close(previous, at);
          const model = String(e.message?.model || 'model');
          const usage = e.message?.usage || {};
          // The request went out at the last "requesting" status; the gap to
          // here is waiting for the first token, and belongs to this call.
          const sentAt = !key && requested != null && requested <= at ? requested : at;
          if (!key) requested = null;
          const s = span(`model-${++models}`, {
            kind: 'model',
            parentId: key || 'run',
            name: `chat ${model}`,
            start: sentAt,
            attrs: {
              'gen_ai.operation.name': 'chat',
              'gen_ai.provider.name': 'anthropic',
              'gen_ai.request.model': model,
            },
          });
          if (typeof usage.input_tokens === 'number') s.attrs['gen_ai.usage.input_tokens'] = usage.input_tokens;
          if (typeof usage.cache_read_input_tokens === 'number') s.attrs['gen_ai.usage.cache_read.input_tokens'] = usage.cache_read_input_tokens;
          if (typeof usage.cache_creation_input_tokens === 'number') s.attrs['gen_ai.usage.cache_creation.input_tokens'] = usage.cache_creation_input_tokens;
          s.attrs['ostler.time_to_first_token_ms'] = at - sentAt;
          openModel.set(key, s);
        } else if (e.type === 'message_delta') {
          const s = openModel.get(key);
          if (!s) break;
          if (typeof e.usage?.output_tokens === 'number') s.attrs['gen_ai.usage.output_tokens'] = e.usage.output_tokens;
          if (e.delta?.stop_reason) s.attrs['gen_ai.response.finish_reasons'] = [String(e.delta.stop_reason)];
        } else if (e.type === 'message_stop') {
          const s = openModel.get(key);
          if (s?.open) close(s, at);
        }
        break;
      }

      case 'assistant': {
        const parent: string = ev.parent_tool_use_id || 'run';
        // Subagents stream no events of their own, so their model calls are
        // inferred: from when the agent last had something to answer (its start
        // or a tool result) to when the message arrives. One span per message id.
        if (ev.parent_tool_use_id && !openModel.has(ev.parent_tool_use_id)) {
          const key: string = ev.parent_tool_use_id;
          const messageId = String(ev.message?.id || `m${at}`);
          const current = agentModel.get(key);
          if (current && current.messageId === messageId) {
            close(current.span, at);
          } else {
            const owner = spans.get(key);
            const from = Math.max(agentReady.get(key) ?? owner?.start ?? at, owner?.start ?? 0);
            const model = String(ev.message?.model || 'model');
            const s = span(`model-${++models}`, {
              kind: 'model',
              parentId: key,
              name: `chat ${model}`,
              start: Math.min(from, at),
              attrs: {
                'gen_ai.operation.name': 'chat',
                'gen_ai.provider.name': 'anthropic',
                'gen_ai.request.model': model,
                'ostler.timing': 'inferred from the events around it',
              },
            });
            const usage = ev.message?.usage || {};
            if (typeof usage.input_tokens === 'number') s.attrs['gen_ai.usage.input_tokens'] = usage.input_tokens;
            if (typeof usage.output_tokens === 'number') s.attrs['gen_ai.usage.output_tokens'] = usage.output_tokens;
            close(s, at);
            agentModel.set(key, { messageId, span: s });
          }
          agentReady.set(key, at);
        }
        for (const block of ev.message?.content || []) {
          if (block?.type !== 'tool_use' || !block.id || spans.has(block.id)) continue;
          const name = String(block.name || 'tool');
          const agent = AGENT_TOOLS.has(name);
          const { server, tool } = toolParts(name);
          const s = span(block.id, {
            kind: agent ? 'agent' : 'tool',
            parentId: parent,
            name: agent ? `invoke_agent ${block.input?.subagent_type || 'subagent'}` : `execute_tool ${tool}`,
            start: at,
            attrs: {
              'gen_ai.operation.name': agent ? 'invoke_agent' : 'execute_tool',
              'gen_ai.tool.name': name,
              'gen_ai.tool.call.id': String(block.id),
              'ostler.input_bytes': size(block.input),
            },
          });
          if (server) {
            s.attrs['mcp.server.name'] = server;
            s.attrs['mcp.method.name'] = 'tools/call';
          }
          if (agent && typeof block.input?.description === 'string') s.attrs['gen_ai.agent.description'] = block.input.description;
        }
        break;
      }

      case 'user': {
        if (ev.isReplay) {
          // The first replay is the prompt itself; later ones are text added while it worked.
          if (++replays > 1) marks.push({ at, label: 'Added message read' });
          break;
        }
        const content = ev.message?.content;
        if (!Array.isArray(content)) break;
        for (const block of content) {
          if (block?.type !== 'tool_result') continue;
          const s = spans.get(block.tool_use_id);
          if (!s) continue;
          if (ev.parent_tool_use_id) agentReady.set(ev.parent_tool_use_id, at);
          // A background agent's call answers at once; its span runs on until the task notification.
          if (background.has(s.id)) {
            s.attrs['ostler.launched_in_ms'] = at - s.start;
            continue;
          }
          close(s, at);
          s.attrs['ostler.result_bytes'] = size(block.content);
          if (block.is_error) s.error = resultText(block.content).slice(0, 300) || 'The tool reported an error';
        }
        break;
      }

      case 'result': {
        results++;
        marks.push({ at, label: results > 1 ? `Answer ${results} finished` : 'Answer finished' });
        const run = spans.get('run');
        if (!run) break;
        // A run can hold several answers (text added mid-run, a background agent
        // reporting back). Cost and API time are running totals for the process;
        // turns, duration and tokens are per answer, so those add up.
        const sum = (k: string, v: unknown) => {
          if (typeof v === 'number') run.attrs[k] = (typeof run.attrs[k] === 'number' ? (run.attrs[k] as number) : 0) + v;
        };
        if (typeof ev.total_cost_usd === 'number') run.attrs['ostler.cost_usd'] = ev.total_cost_usd;
        if (typeof ev.duration_api_ms === 'number') run.attrs['ostler.claude_api_duration_ms'] = ev.duration_api_ms;
        sum('ostler.turns', ev.num_turns);
        sum('ostler.claude_duration_ms', ev.duration_ms);
        sum('gen_ai.usage.input_tokens', ev.usage?.input_tokens);
        sum('gen_ai.usage.output_tokens', ev.usage?.output_tokens);
        if (results > 1) run.attrs['ostler.answers'] = results;
        if (ev.is_error) run.error = typeof ev.result === 'string' && ev.result ? ev.result.slice(0, 300) : String(ev.subtype || 'error');
        break;
      }

      case 'ostler_error': {
        const run = spans.get('run');
        if (run) run.error = String(ev.message || 'error');
        break;
      }

      case 'ostler_exit': {
        runEnd = at;
        const run = spans.get('run');
        if (run && ev.code != null) run.attrs['process.exit.code'] = ev.code;
        if (run && ev.code && ev.code !== 0 && !run.error && !results) run.error = String(ev.stderr || `claude exited with ${ev.code}`).slice(0, 300);
        break;
      }
    }
  }

  function build(): Trace | null {
    if (runStart == null || !spans.has('run')) return null;
    const end = Math.max(runEnd ?? last, runStart);
    const out = [...spans.values()].map((s) => {
      const copy: Span = { ...s, attrs: { ...s.attrs } };
      if (copy.id === 'run') {
        copy.start = runStart as number;
        copy.end = end;
        copy.open = runEnd == null;
      } else if (copy.open) {
        copy.end = Math.max(copy.start, end);
      }
      // A parent that never appeared (a subagent whose Task call was missed): hang it off the run.
      if (copy.parentId && !spans.has(copy.parentId)) copy.parentId = 'run';
      return copy;
    });
    return { id: traceId, start: runStart, end, spans: out, marks: [...marks] };
  }

  return { add, build };
}

export interface Row {
  span: Span;
  depth: number;
}

/** Spans in waterfall order: depth-first from the run, children by start time. */
export function rows(trace: Trace): Row[] {
  const children = new Map<string, Span[]>();
  for (const s of trace.spans) {
    if (!s.parentId) continue;
    const list = children.get(s.parentId) || [];
    list.push(s);
    children.set(s.parentId, list);
  }
  const out: Row[] = [];
  const walk = (s: Span, depth: number) => {
    out.push({ span: s, depth });
    for (const c of (children.get(s.id) || []).sort((a, b) => a.start - b.start || a.end - b.end)) walk(c, depth + 1);
  };
  const root = trace.spans.find((s) => s.kind === 'run');
  if (root) walk(root, 0);
  return out;
}

/** One line for the collapsed view, e.g. "12.4s, 3 model calls, 5 tool calls, 1 failed". */
export function summarise(trace: Trace): string {
  const count = (k: SpanKind) => trace.spans.filter((s) => s.kind === k).length;
  const models = count('model');
  const tools = count('tool');
  const agents = count('agent');
  const failed = trace.spans.filter((s) => (s.kind === 'tool' || s.kind === 'agent') && s.error).length;
  const parts = [
    formatMs(trace.end - trace.start),
    `${models} model ${models === 1 ? 'call' : 'calls'}`,
    `${tools} tool ${tools === 1 ? 'call' : 'calls'}`,
  ];
  if (agents) parts.push(`${agents} ${agents === 1 ? 'subagent' : 'subagents'}`);
  if (failed) parts.push(`${failed} failed`);
  return parts.join(', ');
}

export function formatMs(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)}s`;
  const m = Math.floor(ms / 60_000);
  return `${m}m ${Math.round((ms % 60_000) / 1000)}s`;
}

// ---- OTLP/JSON --------------------------------------------------------------

type OtlpValue =
  | { stringValue: string }
  | { intValue: string }
  | { doubleValue: number }
  | { boolValue: boolean }
  | { arrayValue: { values: OtlpValue[] } };

function otlpValue(v: AttrValue): OtlpValue {
  if (Array.isArray(v)) return { arrayValue: { values: v.map((x) => ({ stringValue: String(x) })) } };
  if (typeof v === 'boolean') return { boolValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { intValue: String(v) } : { doubleValue: v };
  return { stringValue: String(v) };
}

const attributes = (attrs: Record<string, AttrValue>) => Object.entries(attrs).map(([key, value]) => ({ key, value: otlpValue(value) }));

const nanos = (ms: number) => (BigInt(Math.round(ms)) * 1_000_000n).toString();

// SpanKind: 1 internal, 3 client. Status: 0 unset, 2 error.
const SPAN_KIND: Record<SpanKind, number> = { run: 1, startup: 1, model: 3, tool: 1, agent: 1 };

/**
 * The trace as an OTLP/JSON ExportTraceServiceRequest, ready to POST to any
 * collector's /v1/traces, or to save and load into Jaeger, Dash0 and the rest.
 */
export function toOtlp(trace: Trace, meta: { version?: string; sessionId?: string } = {}) {
  const byId = new Map(trace.spans.map((s) => [s.id, s]));
  return {
    resourceSpans: [
      {
        resource: {
          attributes: attributes({
            'service.name': 'ostler',
            ...(meta.version ? { 'service.version': meta.version } : {}),
          }),
        },
        scopeSpans: [
          {
            scope: { name: 'ostler', ...(meta.version ? { version: meta.version } : {}) },
            spans: trace.spans.map((s) => {
              const parent = s.parentId ? byId.get(s.parentId) : undefined;
              const attrs: Record<string, AttrValue> = { ...s.attrs };
              if (meta.sessionId && !attrs['gen_ai.conversation.id']) attrs['gen_ai.conversation.id'] = meta.sessionId;
              if (s.open) attrs['ostler.unfinished'] = true;
              if (s.error) attrs['error.type'] = s.kind === 'startup' ? 'mcp_connect' : 'tool_error';
              return {
                traceId: trace.id,
                spanId: s.hex,
                ...(parent ? { parentSpanId: parent.hex } : {}),
                name: s.name,
                kind: SPAN_KIND[s.kind],
                startTimeUnixNano: nanos(s.start),
                endTimeUnixNano: nanos(s.end),
                attributes: attributes(attrs),
                ...(s.kind === 'run' && trace.marks.length
                  ? { events: trace.marks.map((m) => ({ timeUnixNano: nanos(m.at), name: m.label })) }
                  : {}),
                status: s.error ? { code: 2, message: s.error } : { code: 0 },
              };
            }),
          },
        ],
      },
    ],
  };
}
