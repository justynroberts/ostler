import { useMemo, useState } from 'react';
import { Download, SendDiagonal } from 'iconoir-react';
import { formatMs, rows, summarise, toolParts, toOtlp, type Span, type Trace } from '../trace';

const STEPS = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10_000, 15_000, 30_000, 60_000, 120_000, 300_000];

/** A tick spacing that gives four to eight gridlines across the run. */
function tickStep(total: number): number {
  return STEPS.find((s) => total / s <= 8) ?? STEPS[STEPS.length - 1];
}

function Label({ span }: { span: Span }) {
  switch (span.kind) {
    case 'run':
      return <span className="font-medium">Run</span>;
    case 'startup':
      return <span>Start and connect</span>;
    case 'model':
      return (
        <>
          <span>Model</span>
          <span className="min-w-0 truncate font-mono text-xs text-muted">{String(span.attrs['gen_ai.request.model'] || '')}</span>
        </>
      );
    case 'agent':
      return (
        <>
          <span>Subagent</span>
          <span className="min-w-0 truncate text-xs text-muted">{String(span.attrs['gen_ai.agent.description'] || '')}</span>
        </>
      );
    case 'tool': {
      const { server, tool } = toolParts(String(span.attrs['gen_ai.tool.name'] || span.name));
      return (
        <>
          <span className={server ? 'font-medium' : ''}>{server || 'built-in'}</span>
          <span className="min-w-0 truncate font-mono text-xs text-muted">{tool}</span>
        </>
      );
    }
  }
}

function describeSpan(span: Span): string {
  const bits = [formatMs(span.end - span.start)];
  if (span.open) bits.push('no end seen');
  if (span.error) bits.push('failed');
  return bits.join(', ');
}

interface Props {
  trace: Trace;
  /** True when a collector is set up, so sending is possible. */
  collector: boolean;
  onSend: (trace: Trace) => Promise<void>;
  /** The run is still going: the trace grows, and exporting waits until it ends. */
  live?: boolean;
}

export function Waterfall({ trace, collector, onSend, live }: Props) {
  const list = useMemo(() => rows(trace), [trace]);
  const [selected, setSelected] = useState<string | null>(null);
  const [sendState, setSendState] = useState<{ busy: boolean; text: string; error: boolean }>({ busy: false, text: '', error: false });
  const total = Math.max(trace.end - trace.start, 1);
  const step = tickStep(total);
  const ticks = Array.from({ length: Math.floor(total / step) + 1 }, (_, i) => i * step);
  const pct = (ms: number) => `${Math.min(100, Math.max(0, ((ms - trace.start) / total) * 100))}%`;
  const chosen = list.find((r) => r.span.id === selected)?.span;
  const sessionId = String(list[0]?.span.attrs['gen_ai.conversation.id'] || '');

  const download = () => {
    const body = JSON.stringify(toOtlp(trace, { version: __OSTLER_VERSION__, sessionId }), null, 2);
    const url = URL.createObjectURL(new Blob([body], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `ostler-trace-${new Date(trace.start).toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const send = async () => {
    setSendState({ busy: true, text: 'Sending', error: false });
    try {
      await onSend(trace);
      setSendState({ busy: false, text: 'Sent to the collector', error: false });
    } catch (e) {
      setSendState({ busy: false, text: (e as Error).message, error: true });
    }
  };

  return (
    <div className="space-y-2 border-t border-line px-3 py-2.5">
      <div className="waterfall" role="group" aria-label="Waterfall of this run">
        <div className="wf-row wf-axis" aria-hidden>
          <span />
          <div className="wf-track">
            {ticks.map((t) => (
              <span key={t} className="wf-tick" style={{ left: pct(trace.start + t) }}>
                {step >= 1000 ? `${t / 1000}s` : `${t}ms`}
              </span>
            ))}
            {trace.marks.map((m, i) => (
              <span key={i} className="wf-mark" style={{ left: pct(m.at) }} title={`${m.label} at ${formatMs(m.at - trace.start)}`} />
            ))}
          </div>
          <span />
        </div>
        {list.map(({ span, depth }) => {
          const width = Math.max(((span.end - span.start) / total) * 100, 0);
          const on = selected === span.id;
          return (
            <button
              key={span.id}
              type="button"
              className="wf-row wf-item"
              aria-pressed={on}
              onClick={() => setSelected(on ? null : span.id)}
              title={`${span.name}: ${describeSpan(span)}`}
            >
              <span className="flex min-w-0 items-center gap-1.5 text-sm" style={{ paddingLeft: `${depth * 12}px` }}>
                <Label span={span} />
              </span>
              <span className="wf-track">
                {ticks.map((t) => (
                  <span key={t} className="wf-grid" style={{ left: pct(trace.start + t) }} />
                ))}
                <span
                  className={`wf-bar wf-${span.kind}${span.error ? ' wf-error' : ''}${span.open ? ' wf-open' : ''}`}
                  style={{ left: pct(span.start), width: `${width}%` }}
                />
              </span>
              <span className={`text-right text-xs tabular-nums ${span.error ? 'text-danger' : 'text-muted'}`}>
                {formatMs(span.end - span.start)}
              </span>
            </button>
          );
        })}
      </div>

      {chosen && (
        <div className="rounded-control border border-line px-3 py-2" aria-live="polite">
          <p className="font-mono text-xs">{chosen.name}</p>
          <p className="text-xs text-muted">
            Starts at {formatMs(chosen.start - trace.start)}, takes {describeSpan(chosen)}
          </p>
          {chosen.error && <p className="mt-1 whitespace-pre-wrap break-words text-xs text-danger">{chosen.error}</p>}
          <dl className="mt-1.5 grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-3 gap-y-0.5 font-mono text-xs">
            {Object.entries(chosen.attrs).map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="truncate text-muted">{k}</dt>
                <dd className="break-words">{Array.isArray(v) ? v.join(', ') : String(v)}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}

      {!live && <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn" onClick={download}>
          <Download width={16} height={16} strokeWidth={1.8} aria-hidden />
          Download OTLP JSON
        </button>
        <button
          type="button"
          className="btn"
          onClick={send}
          disabled={!collector || sendState.busy}
          title={collector ? undefined : 'Set a collector under Run settings first'}
        >
          <SendDiagonal width={16} height={16} strokeWidth={1.8} aria-hidden />
          Send to collector
        </button>
        {sendState.text && (
          <span role="status" className={`text-xs ${sendState.error ? 'text-danger' : 'text-muted'}`}>
            {sendState.text}
          </span>
        )}
        {!collector && !sendState.text && <span className="text-xs text-muted">Set a collector under Run settings to send.</span>}
      </div>}
    </div>
  );
}

/** The collapsed row in the transcript; opens to the waterfall. */
export function TraceRow(props: Props & { defaultOpen?: boolean; onOpenChange?: (open: boolean) => void }) {
  const { defaultOpen, onOpenChange, ...rest } = props;
  const [open, setOpen] = useState(!!defaultOpen);
  return (
    <details
      className="rounded-control border border-line"
      open={defaultOpen}
      onToggle={(e) => {
        setOpen(e.currentTarget.open);
        onOpenChange?.(e.currentTarget.open);
      }}
    >
      <summary className="flex min-h-[36px] cursor-pointer list-none items-center gap-2 px-3 text-sm">
        <span className="font-medium">Waterfall</span>
        {rest.live && <span className="font-mono text-[0.6875rem] text-accent">live</span>}
        <span className="min-w-0 flex-1 truncate text-xs tabular-nums text-muted">{summarise(rest.trace)}</span>
      </summary>
      {open && <Waterfall {...rest} />}
    </details>
  );
}
