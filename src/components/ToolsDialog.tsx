import { useCallback, useEffect, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Refresh, Search, WarningTriangle, Xmark } from 'iconoir-react';
import type { McpServer } from '../types';

export interface ToolInfo {
  name: string;
  description?: string;
  inputSchema?: { properties?: Record<string, { type?: string | string[]; description?: string; enum?: unknown[] }>; required?: string[] };
}

const cache = new Map<string, ToolInfo[]>();
const keyOf = (s: McpServer) => `${s.id}:${JSON.stringify(s.config)}`;

interface Props {
  server: McpServer | null;
  /** Tool names claude reported for this server on the last turn, as a fallback. */
  seen: string[];
  onClose: () => void;
  onCount: (name: string, count: number) => void;
}

export function ToolsDialog({ server, seen, onClose, onCount }: Props) {
  const [tools, setTools] = useState<ToolInfo[] | null>(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');

  const load = useCallback(
    async (force: boolean) => {
      if (!server) return;
      const key = keyOf(server);
      if (!force && cache.has(key)) return setTools(cache.get(key)!);
      setTools(null);
      setError('');
      try {
        const res = await fetch('/api/tools', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name: server.name }),
        });
        const body = await res.json();
        if (!res.ok) throw new Error(body.error || 'The server did not answer.');
        cache.set(key, body.tools);
        setTools(body.tools);
        onCount(server.name, body.tools.length);
      } catch (e) {
        setError((e as Error).message);
      }
    },
    [server, onCount],
  );

  useEffect(() => {
    setFilter('');
    if (server) load(false);
  }, [server, load]);

  const q = filter.trim().toLowerCase();
  const shown = (tools || []).filter((t) => !q || `${t.name} ${t.description || ''}`.toLowerCase().includes(q));

  return (
    <Dialog.Root open={!!server} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="dialog-panel" style={{ width: 'min(680px, calc(100vw - 32px))' }} aria-describedby={undefined}>
          <div className="mb-3 flex items-center justify-between gap-2">
            <Dialog.Title className="min-w-0 truncate text-lg font-semibold tracking-tight">
              {server?.name} tools
              {tools && <span className="ml-2 text-sm font-normal tabular-nums text-muted">{tools.length}</span>}
            </Dialog.Title>
            <span className="flex items-center gap-1">
              <button className="btn" onClick={() => load(true)} disabled={!tools && !error}>
                <Refresh width={16} height={16} strokeWidth={1.8} aria-hidden />
                Reload tools
              </button>
              <Dialog.Close className="icon-btn" aria-label="Close">
                <Xmark width={20} height={20} strokeWidth={1.8} aria-hidden />
              </Dialog.Close>
            </span>
          </div>

          {!tools && !error && (
            <div aria-busy="true" aria-label="Asking the server for its tools" className="space-y-2">
              <p className="text-sm text-muted">Starting the server and asking for its tools. A first npx or uvx run can take a while.</p>
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="working h-11 rounded-control bg-sunken" />
              ))}
            </div>
          )}

          {error && (
            <div>
              <p role="alert" className="flex items-start gap-2 text-sm text-danger">
                <WarningTriangle width={16} height={16} strokeWidth={1.8} className="mt-0.5 shrink-0" aria-hidden />
                {error}
              </p>
              {seen.length > 0 && (
                <>
                  <h3 className="mt-4 text-sm font-semibold">Seen on the last turn</h3>
                  <ul className="mt-1 space-y-0.5">
                    {seen.map((n) => (
                      <li key={n} className="font-mono text-xs">{n}</li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}

          {tools && tools.length === 0 && <p className="text-sm text-muted">This server connected but exposes no tools. It may only offer prompts or resources.</p>}

          {tools && tools.length > 0 && (
            <>
              {tools.length > 6 && (
                <div className="relative mb-2">
                  <Search width={16} height={16} strokeWidth={1.8} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" aria-hidden />
                  <input className="field pl-9" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter tools" aria-label="Filter tools" />
                </div>
              )}
              {shown.length === 0 && <p className="py-2 text-sm text-muted">No tool matches "{filter.trim()}".</p>}
              <ul>
                {shown.map((t) => {
                  const props = Object.entries(t.inputSchema?.properties || {});
                  const required = new Set(t.inputSchema?.required || []);
                  return (
                    <li key={t.name} className="border-b border-line last:border-b-0">
                      <details>
                        <summary className="flex min-h-[44px] cursor-pointer list-none items-baseline gap-3 py-2.5">
                          <span className="shrink-0 font-mono text-sm font-medium">{t.name}</span>
                          <span className="min-w-0 flex-1 truncate text-sm text-muted">{(t.description || '').split('\n')[0]}</span>
                          <span className="shrink-0 text-xs tabular-nums text-muted">
                            {props.length} {props.length === 1 ? 'param' : 'params'}
                          </span>
                        </summary>
                        <div className="pb-3">
                          {t.description && <p className="max-w-[68ch] whitespace-pre-wrap text-sm">{t.description}</p>}
                          {props.length > 0 && (
                            <dl className="mt-2 space-y-1.5">
                              {props.map(([name, p]) => (
                                <div key={name} className="grid grid-cols-[minmax(0,11rem)_1fr] gap-3 text-sm">
                                  <dt className="min-w-0">
                                    <span className="block truncate font-mono text-xs">{name}</span>
                                    <span className="block text-xs text-muted">
                                      {Array.isArray(p.type) ? p.type.join(' or ') : p.type || 'any'}
                                      {required.has(name) ? ', required' : ''}
                                    </span>
                                  </dt>
                                  <dd className="min-w-0 text-muted">
                                    {p.description || ''}
                                    {p.enum && <span className="block font-mono text-xs">{p.enum.map(String).join(' | ')}</span>}
                                  </dd>
                                </div>
                              ))}
                            </dl>
                          )}
                        </div>
                      </details>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
