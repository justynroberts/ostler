import { useEffect, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Play, Square, Xmark } from 'iconoir-react';
import * as api from '../api';
import { createTraceBuilder, type Trace } from '../trace';
import type { Item, McpServer } from '../types';
import { Transcript } from './Transcript';
import { MODELS } from './Composer';
import { MOD } from '../platform';

interface Side {
  model: string;
  enabled: string[];
}

interface Result {
  items: Item[];
  draft: string;
  running: boolean;
  live: Trace | null;
}

const EMPTY: Result = { items: [], draft: '', running: false, live: null };

interface Props {
  open: boolean;
  servers: McpServer[];
  /** What the main view would run with now, the starting point for both sides. */
  model: string;
  enabled: string[];
  onClose: () => void;
  onSendTrace: (trace: Trace) => Promise<void>;
  collector: boolean;
}

function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((c: any) => (c?.type === 'text' ? c.text : JSON.stringify(c))).join('\n');
  return JSON.stringify(content);
}

/** The numbers worth comparing, read off a finished trace. */
function stats(trace: Trace | undefined) {
  const run = trace?.spans.find((s) => s.kind === 'run');
  if (!trace || !run) return null;
  const n = (k: string) => (typeof run.attrs[k] === 'number' ? (run.attrs[k] as number) : null);
  return {
    seconds: (trace.end - trace.start) / 1000,
    cost: n('ostler.cost_usd'),
    turns: n('ostler.turns'),
    tools: trace.spans.filter((s) => s.kind === 'tool').length,
    output: n('gen_ai.usage.output_tokens'),
    failed: trace.spans.some((s) => s.error),
  };
}

/**
 * The same prompt, two setups, side by side: each side picks its model and its servers, both run
 * as fresh sessions at once, and each ends with its own waterfall and numbers to compare.
 */
export function CompareDialog({ open, servers, model, enabled, onClose, onSendTrace, collector }: Props) {
  const [prompt, setPrompt] = useState('');
  const [sides, setSides] = useState<[Side, Side]>([
    { model, enabled },
    { model, enabled },
  ]);
  const [results, setResults] = useState<[Result, Result]>([EMPTY, EMPTY]);
  const controllers = useRef<(AbortController | null)[]>([null, null]);
  const running = results.some((r) => r.running);

  // Opening starts both sides from what the main view has switched on.
  useEffect(() => {
    if (open && !running) setSides([{ model, enabled }, { model, enabled }]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const setSide = (i: number, next: Partial<Side>) =>
    setSides((s) => (i === 0 ? [{ ...s[0], ...next }, s[1]] : [s[0], { ...s[1], ...next }]) as [Side, Side]);
  const update = (i: number, fn: (r: Result) => Result) =>
    setResults((r) => (i === 0 ? [fn(r[0]), r[1]] : [r[0], fn(r[1])]) as [Result, Result]);

  const runSide = async (i: number, text: string) => {
    const side = sides[i];
    const controller = new AbortController();
    controllers.current[i] = controller;
    const tracer = createTraceBuilder();
    let lastLive = 0;
    let gotResult = false;
    const push = (item: Item) => update(i, (r) => ({ ...r, items: [...r.items, item] }));
    update(i, () => ({ ...EMPTY, running: true, items: [{ kind: 'user', text, servers: side.enabled }] }));

    const onEvent = (ev: Record<string, any>) => {
      tracer.add(ev);
      const now = Date.now();
      if (now - lastLive > 300) {
        lastLive = now;
        const live = tracer.build();
        update(i, (r) => ({ ...r, live }));
      }
      switch (ev.type) {
        case 'stream_event': {
          const e = ev.event;
          if (ev.parent_tool_use_id) break;
          if (e?.type === 'message_start') update(i, (r) => ({ ...r, draft: '' }));
          if (e?.type === 'content_block_delta' && e.delta?.type === 'text_delta') update(i, (r) => ({ ...r, draft: r.draft + e.delta.text }));
          break;
        }
        case 'assistant':
          update(i, (r) => ({ ...r, draft: '' }));
          for (const block of ev.message?.content || []) {
            if (block.type === 'text' && block.text?.trim()) push({ kind: 'assistant', text: block.text });
            if (block.type === 'tool_use') push({ kind: 'tool', id: block.id, name: block.name, input: block.input });
          }
          break;
        case 'user': {
          const content = ev.message?.content;
          if (ev.isReplay || !Array.isArray(content)) break;
          for (const block of content) {
            if (block.type !== 'tool_result') continue;
            update(i, (r) => ({
              ...r,
              items: r.items.map((it) =>
                it.kind === 'tool' && it.id === block.tool_use_id ? { ...it, result: resultText(block.content), isError: !!block.is_error } : it,
              ),
            }));
          }
          break;
        }
        case 'result':
          gotResult = true;
          if (ev.is_error) push({ kind: 'error', text: typeof ev.result === 'string' && ev.result ? ev.result : `The run ended early (${ev.subtype || 'error'}).` });
          push({ kind: 'meta', costUsd: ev.total_cost_usd, ms: ev.duration_ms, turns: ev.num_turns });
          break;
        case 'ostler_error':
          gotResult = true;
          push({ kind: 'error', text: ev.message });
          break;
        case 'ostler_exit':
          if (!gotResult && !controller.signal.aborted) push({ kind: 'error', text: ev.stderr || `claude stopped with exit code ${ev.code ?? ev.signal}.` });
          break;
      }
    };

    try {
      await api.chat({ prompt: text, enabled: side.enabled, settings: { model: side.model } }, onEvent, controller.signal);
    } catch (err) {
      push(controller.signal.aborted ? { kind: 'meta', note: 'Stopped' } : { kind: 'error', text: (err as Error).message });
    } finally {
      const trace = tracer.build();
      update(i, (r) => ({ ...r, running: false, draft: '', live: null, items: trace ? [...r.items, { kind: 'trace', trace }] : r.items }));
      controllers.current[i] = null;
    }
  };

  const run = () => {
    const text = prompt.trim();
    if (!text || running) return;
    runSide(0, text);
    runSide(1, text);
  };
  const stop = () => controllers.current.forEach((c) => c?.abort());

  const finished = results.map((r) => stats((r.items.find((it) => it.kind === 'trace') as { trace: Trace } | undefined)?.trace));

  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && !running && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content
          className="fixed inset-3 z-50 flex flex-col overflow-hidden rounded-panel border border-line-strong bg-bg md:inset-6"
          aria-describedby="cmp-desc"
          onEscapeKeyDown={(e) => running && e.preventDefault()}
        >
          <div className="flex h-12 shrink-0 items-center gap-3 border-b border-line px-4">
            <Dialog.Title className="text-[0.9375rem] font-semibold">Compare</Dialog.Title>
            <p id="cmp-desc" className="min-w-0 flex-1 truncate text-xs text-muted">
              One prompt, two setups, run at once as fresh sessions.
            </p>
            <Dialog.Close className="icon-btn" aria-label="Close" disabled={running} title={running ? 'Stop the runs first' : 'Close'}>
              <Xmark width={18} height={18} strokeWidth={1.8} aria-hidden />
            </Dialog.Close>
          </div>

          <div className="shrink-0 border-b border-line p-4">
            <div className="flex items-end gap-2">
              <label htmlFor="cmp-prompt" className="sr-only">Prompt</label>
              <textarea
                id="cmp-prompt"
                className="field min-h-[44px] flex-1 resize-y text-base"
                rows={2}
                value={prompt}
                placeholder="The prompt both sides get"
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    run();
                  }
                }}
                autoFocus
              />
              {running ? (
                <button className="btn min-h-[44px] px-4" onClick={stop}>
                  <Square width={16} height={16} strokeWidth={1.8} aria-hidden />
                  Stop both
                </button>
              ) : (
                <button className="btn btn-primary min-h-[44px] px-4" onClick={run} disabled={!prompt.trim()} title={`${MOD} Enter`}>
                  <Play width={16} height={16} strokeWidth={1.8} aria-hidden />
                  Run both
                </button>
              )}
            </div>
          </div>

          <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-2">
            {sides.map((side, i) => {
              const s = finished[i];
              const other = finished[1 - i];
              const better = (a: number | null | undefined, b: number | null | undefined) => a != null && b != null && a < b;
              return (
                <section key={i} aria-label={`Side ${i ? 'B' : 'A'}`} className={`flex min-h-0 flex-col ${i ? 'border-t border-line md:border-l md:border-t-0' : ''}`}>
                  <div className="shrink-0 space-y-2 border-b border-line bg-rail px-4 py-3">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-accent">{i ? 'B' : 'A'}</span>
                      <label htmlFor={`cmp-model-${i}`} className="sr-only">Model for side {i ? 'B' : 'A'}</label>
                      <select
                        id={`cmp-model-${i}`}
                        className="h-7 rounded-control border border-line bg-bg px-2 font-mono text-[0.6875rem] text-text disabled:opacity-50"
                        value={side.model}
                        disabled={running}
                        onChange={(e) => setSide(i, { model: e.target.value })}
                      >
                        <option value="">Default model</option>
                        {MODELS.map((m) => (
                          <option key={m} value={m}>{m}</option>
                        ))}
                        {side.model && !MODELS.includes(side.model) && <option value={side.model}>{side.model}</option>}
                      </select>
                      {s && (
                        <p className="ml-auto flex flex-wrap justify-end gap-x-3 font-mono text-[0.6875rem] tabular-nums text-muted">
                          <span className={better(s.seconds, other?.seconds) ? 'text-accent' : ''}>{s.seconds.toFixed(1)}s</span>
                          {s.cost != null && <span className={better(s.cost, other?.cost) ? 'text-accent' : ''}>${s.cost.toFixed(4)}</span>}
                          {s.turns != null && <span>{s.turns} turns</span>}
                          <span>{s.tools} tools</span>
                          {s.output != null && <span>{s.output} out</span>}
                          {s.failed && <span className="text-danger">errors</span>}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1.5" role="group" aria-label={`Servers for side ${i ? 'B' : 'A'}`}>
                      {servers.map((srv) => {
                        const on = side.enabled.includes(srv.name);
                        return (
                          <button
                            key={srv.id}
                            type="button"
                            aria-pressed={on}
                            disabled={running}
                            className={`h-6 rounded-chip border px-2 font-mono text-[0.6875rem] transition-colors disabled:opacity-50 ${
                              on ? 'border-accent bg-accent-soft text-accent' : 'border-line text-muted hover:text-text'
                            }`}
                            onClick={() => setSide(i, { enabled: on ? side.enabled.filter((n) => n !== srv.name) : [...side.enabled, srv.name] })}
                          >
                            {srv.name}
                          </button>
                        );
                      })}
                      {!servers.length && <span className="text-xs text-muted">No servers yet. Add some in the rail.</span>}
                    </div>
                  </div>
                  {results[i].items.length ? (
                    <Transcript
                      items={results[i].items}
                      draft={results[i].draft}
                      running={results[i].running}
                      collector={collector}
                      onSendTrace={onSendTrace}
                      liveTrace={results[i].live}
                    />
                  ) : (
                    <p className="p-6 text-sm text-muted">
                      Pick this side’s model and servers. Change one thing between A and B to see what it does to the answer, the time and the cost.
                    </p>
                  )}
                </section>
              );
            })}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
