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

function ToolRow({ item, running }: { item: Extract<Item, { kind: 'tool' }>; running: boolean }) {
  const parts = item.name.startsWith('mcp__') ? item.name.split('__') : null;
  const server = parts ? parts[1] : 'built-in';
  const tool = parts ? parts.slice(2).join('__') : item.name;
  const waiting = item.result === undefined;
  const state = waiting ? (running ? 'Running' : 'No result') : item.isError ? 'Failed' : 'Done';

  return (
    <details className="rounded-control border border-line bg-sunken">
      <summary className="flex min-h-[36px] cursor-pointer list-none items-center gap-2 px-3 text-sm">
        <Tools width={16} height={16} strokeWidth={1.8} className="shrink-0 text-muted" aria-hidden />
        <span className="font-medium">{server}</span>
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted">{tool}</span>
        <span className={`text-xs ${item.isError ? 'text-danger' : 'text-muted'} ${waiting && running ? 'working' : ''}`}>{state}</span>
      </summary>
      <div className="space-y-2 border-t border-line px-3 py-2.5">
        <div>
          <p className="mb-1 text-xs font-medium text-muted">Input</p>
          <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words font-mono text-xs">{pretty(item.input)}</pre>
        </div>
        {!waiting && (
          <div>
            <p className="mb-1 text-xs font-medium text-muted">Result</p>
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
}

export function Transcript({ items, draft, running, collector, onSendTrace }: TranscriptProps) {
  const endRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  useEffect(() => {
    if (stick.current) endRef.current?.scrollIntoView({ block: 'end' });
  }, [items, draft]);

  return (
    <div
      ref={boxRef}
      className="min-h-0 flex-1 overflow-y-auto px-5 py-5 md:px-8"
      onScroll={(e) => {
        const el = e.currentTarget;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
      }}
    >
      <div className="max-w-[76ch] space-y-4">
        {items.map((item, i) => {
          switch (item.kind) {
            case 'user':
              return (
                <div key={i} className="pt-2">
                  <p className="text-xs text-muted">{item.added ? 'You, added while it was working' : `You, with ${list(item.servers)}`}</p>
                  <p className="mt-0.5 whitespace-pre-wrap font-medium">{item.text}</p>
                </div>
              );
            case 'assistant':
              return (
                <div key={i} className="prose-ostler">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{item.text}</ReactMarkdown>
                </div>
              );
            case 'tool':
              return <ToolRow key={i} item={item} running={running} />;
            case 'trace':
              return <TraceRow key={i} trace={item.trace} collector={collector} onSend={onSendTrace} />;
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
                <p key={i} className="border-b border-line pb-4 text-xs tabular-nums text-muted">
                  {bits.join(', ')}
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
        <div ref={endRef} />
      </div>
    </div>
  );
}
