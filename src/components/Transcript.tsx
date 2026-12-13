import { useEffect, useRef } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Tools, WarningTriangle } from 'iconoir-react';
import type { Item } from '../types';
import type { Trace } from '../trace';
import { TraceRow } from './Waterfall';

function pretty(value: unknown): string {
  if (typeof value === 'string') {
    try {
      return JSON.stringify(JSON.parse(value), null, 2);
    } catch {
      return value;
    }
  }
  return JSON.stringify(value, null, 2) ?? '';
}

function ToolRow({ item, running, joined }: { item: Extract<Item, { kind: 'tool' }>; running: boolean; joined: boolean }) {
  const parts = item.name.startsWith('mcp__') ? item.name.split('__') : null;
  const server = parts ? parts[1] : 'built-in';
  const tool = parts ? parts.slice(2).join('__') : item.name;
  const waiting = item.result === undefined;
  const state = waiting ? (running ? 'Running' : 'No result') : item.isError ? 'Failed' : 'Done';

  const tone = item.isError ? 'text-danger' : waiting && running ? 'text-accent' : 'text-faint';

  return (
    <details className={`group/tool ${joined ? '!mt-0' : ''}`}>
      <summary className="-ml-px flex min-h-[30px] cursor-pointer list-none items-center gap-2 rounded-r-control border-l border-line pl-3 pr-2 text-sm hover:bg-hover group-open/tool:border-accent group-open/tool:bg-hover">
        <Tools width={14} height={14} strokeWidth={1.8} className={`shrink-0 ${tone}`} aria-hidden />
        <span className="min-w-0 flex-1 truncate font-mono text-[0.75rem]">
          <span className="text-muted">{server}</span>
          <span className="px-1 text-faint">/</span>
          <span className="text-text">{tool}</span>
        </span>
        <span className={`font-mono text-[0.6875rem] ${tone} ${waiting && running ? 'working' : ''}`}>{state.toLowerCase()}</span>
      </summary>
      <div className="mb-2 ml-3 mt-1 space-y-3 rounded-control border border-line bg-rail px-3 py-2.5">
        <div>
          <p className="mb-1 font-mono text-[0.6875rem] text-faint">input</p>
          <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words font-mono text-xs">{pretty(item.input)}</pre>
        </div>
        {!waiting && (
          <div>
            <p className="mb-1 font-mono text-[0.6875rem] text-faint">result</p>
            <pre className={`max-h-72 overflow-auto whitespace-pre-wrap break-words font-mono text-xs ${item.isError ? 'text-danger' : ''}`}>
              {pretty(item.result)}
            </pre>
          </div>
        )}
      </div>
    </details>
  );
}

const list = (names: string[]) =>
  names.length === 0 ? 'no MCP servers' : names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

interface TranscriptProps {
  items: Item[];
  draft: string;
  running: boolean;
  collector: boolean;
  onSendTrace: (trace: Trace) => Promise<void>;
  /** The run in progress as a trace, while it runs. */
  liveTrace?: Trace | null;
  onLiveOpen?: (open: boolean) => void;
}

export function Transcript({ items, draft, running, collector, onSendTrace, liveTrace, onLiveOpen }: TranscriptProps) {
  const endRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  useEffect(() => {
    if (stick.current) endRef.current?.scrollIntoView({ block: 'end' });
  }, [items, draft]);

  return (
    <div
      ref={boxRef}
      className="min-h-0 flex-1 overflow-y-auto px-5 py-6 md:px-10"
      onScroll={(e) => {
        const el = e.currentTarget;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
      }}
    >
      <div className="mx-auto max-w-[80ch] space-y-4">
        {items.map((item, i) => {
          switch (item.kind) {
            case 'user':
              return (
                <div key={i} className={`rounded-panel border border-line bg-surface px-4 py-3 ${i ? 'mt-8' : ''}`}>
                  <p className="font-mono text-[0.6875rem] text-faint">{item.added ? 'you, added while it was working' : `you, with ${list(item.servers)}`}</p>
                  <p className="mt-1 whitespace-pre-wrap">{item.text}</p>
                </div>
              );
            case 'assistant':
              return (
                <div key={i} className="prose-ostler">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{item.text}</ReactMarkdown>
                </div>
              );
            case 'tool':
              return <ToolRow key={i} item={item} running={running} joined={items[i - 1]?.kind === 'tool'} />;
            case 'trace':
              return <TraceRow key={i} trace={item.trace} collector={collector} onSend={onSendTrace} defaultOpen={item.open} />;
            case 'error':
              return (
                <p key={i} role="alert" className="flex items-start gap-2 whitespace-pre-wrap text-sm text-danger">
                  <WarningTriangle width={16} height={16} strokeWidth={1.8} className="mt-0.5 shrink-0" aria-hidden />
                  {item.text}
                </p>
              );
            case 'meta': {
              const bits = [
                item.note,
                item.turns != null ? `${item.turns} ${item.turns === 1 ? 'turn' : 'turns'}` : '',
                item.ms != null ? `${(item.ms / 1000).toFixed(1)}s` : '',
                item.costUsd != null ? `$${item.costUsd.toFixed(4)}` : '',
              ].filter(Boolean);
              return (
                <p key={i} className="font-mono text-[0.6875rem] tabular-nums text-faint">
                  {bits.join('  ·  ')}
                </p>
              );
            }
          }
        })}
        {draft && (
          <div className="prose-ostler">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{draft}</ReactMarkdown>
          </div>
        )}
        {running && !draft && <p className="working text-sm text-muted">Working</p>}
        {running && liveTrace && <TraceRow key="live" trace={liveTrace} collector={false} onSend={onSendTrace} live onOpenChange={onLiveOpen} />}
        <div ref={endRef} />
      </div>
    </div>
  );
}
