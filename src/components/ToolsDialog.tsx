import { useCallback, useEffect, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Refresh, Search, WarningTriangle, Xmark } from 'iconoir-react';
import { inspect, type Inspection } from '../api';
import type { McpServer } from '../types';

const cache = new Map<string, Inspection>();
const keyOf = (s: McpServer) => `${s.id}:${JSON.stringify(s.config)}:${s.signedIn ? `${s.authKind}:${s.authHeader || ''}` : 0}`;

type View = 'tools' | 'prompts' | 'resources' | 'instructions';

interface Props {
  server: McpServer | null;
  /** Tool names claude reported for this server on the last turn, as a fallback. */
  seen: string[];
  onClose: () => void;
  onCount: (name: string, count: number) => void;
  onNeedsAuth: (name: string) => void;
  onSignIn: (server: McpServer) => void;
}

export function ToolsDialog({ server, seen, onClose, onCount, onNeedsAuth, onSignIn }: Props) {
  const [data, setData] = useState<Inspection | null>(null);
  const [error, setError] = useState('');
  const [needsAuth, setNeedsAuth] = useState(false);
  const [filter, setFilter] = useState('');
  const [view, setView] = useState<View>('tools');

  const load = useCallback(
    async (force: boolean) => {
      if (!server) return;
      const key = keyOf(server);
      if (!force && cache.has(key)) return setData(cache.get(key)!);
      setData(null);
      setError('');
      setNeedsAuth(false);
      try {
        const found = await inspect(server.name);
        cache.set(key, found);
        setData(found);
        onCount(server.name, found.tools.length);
      } catch (e) {
        const err = e as Error & { needsAuth?: boolean };
        setError(err.message);
        setNeedsAuth(!!err.needsAuth);
        if (err.needsAuth) onNeedsAuth(server.name);
      }
    },
    [server, onCount, onNeedsAuth],
  );

  useEffect(() => {
    setFilter('');
    setView('tools');
    if (server) load(false);
  }, [server, load]);

  const q = filter.trim().toLowerCase();
  const tools = (data?.tools || []).filter((t) => !q || `${t.name} ${t.description || ''}`.toLowerCase().includes(q));
  const views: { id: View; label: string; count?: number }[] = data
    ? [
        { id: 'tools', label: 'Tools', count: data.tools.length },
        ...(data.prompts.length ? [{ id: 'prompts' as View, label: 'Prompts', count: data.prompts.length }] : []),
        ...(data.resources.length ? [{ id: 'resources' as View, label: 'Resources', count: data.resources.length }] : []),
        ...(data.instructions ? [{ id: 'instructions' as View, label: 'Instructions' }] : []),
      ]
    : [];

  return (
    <Dialog.Root open={!!server} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="dialog-panel" style={{ width: 'min(680px, calc(100vw - 32px))' }} aria-describedby={undefined}>
          <div className="mb-3 flex items-center justify-between gap-2">
            <Dialog.Title className="min-w-0 truncate text-lg font-semibold tracking-tight">What {server?.name} gives the model</Dialog.Title>
            <span className="flex items-center gap-1">
              <button className="btn" onClick={() => load(true)} disabled={!data && !error}>
                <Refresh width={16} height={16} strokeWidth={1.8} aria-hidden />
                Reload
              </button>
              <Dialog.Close className="icon-btn" aria-label="Close">
                <Xmark width={20} height={20} strokeWidth={1.8} aria-hidden />
              </Dialog.Close>
            </span>
          </div>

          {!data && !error && (
            <div aria-busy="true" aria-label="Asking the server what it offers" className="space-y-2">
              <p className="text-sm text-muted">Connecting to the server. A first npx or uvx run can take a while.</p>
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
              {needsAuth && server && (
                <div className="mt-3 flex items-center gap-3">
                  <button className="btn btn-primary" onClick={() => onSignIn(server)}>
                    Connect {server.name}
                  </button>
                  <span className="text-sm text-muted">Sign in, or use an API key.</span>
                </div>
              )}
              {seen.length > 0 && (
                <>
                  <h3 className="mt-4 text-sm font-semibold">Tools seen on the last turn</h3>
                  <ul className="mt-1 space-y-0.5">
                    {seen.map((n) => (
                      <li key={n} className="font-mono text-xs">{n}</li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}

          {data && (
            <>
              {views.length > 1 && (
                <div role="tablist" aria-label="What to show" className="mb-3 inline-flex rounded-control border border-line bg-sunken p-0.5">
                  {views.map((v) => (
                    <button
                      key={v.id}
                      role="tab"
                      aria-selected={view === v.id}
                      onClick={() => setView(v.id)}
                      className={`min-h-[30px] rounded-[8px] px-3 text-sm font-medium ${view === v.id ? 'bg-strong text-text' : 'text-muted'}`}
                    >
                      {v.label}
                      {v.count != null && <span className="ml-1.5 tabular-nums text-muted">{v.count}</span>}
                    </button>
                  ))}
                </div>
              )}

              {view === 'tools' && data.tools.length === 0 && (
                <p className="text-sm text-muted">This server connected but has no tools.</p>
              )}
              {view === 'tools' && data.tools.length > 0 && (
                <>
                  {data.tools.length > 6 && (
                    <div className="relative mb-2">
                      <Search width={16} height={16} strokeWidth={1.8} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" aria-hidden />
                      <input className="field pl-9" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter tools" aria-label="Filter tools" />
                    </div>
                  )}
                  {tools.length === 0 && <p className="py-2 text-sm text-muted">No tool matches "{filter.trim()}".</p>}
                  <ul>
                    {tools.map((t) => {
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

              {view === 'prompts' && (
                <ul>
                  {data.prompts.map((p) => (
                    <li key={p.name} className="border-b border-line py-2.5 last:border-b-0">
                      <p className="font-mono text-sm font-medium">{p.name}</p>
                      {p.description && <p className="max-w-[68ch] text-sm text-muted">{p.description}</p>}
                      {p.arguments.length > 0 && (
                        <p className="mt-1 text-xs text-muted">
                          Takes{' '}
                          {p.arguments.map((a, i) => (
                            <span key={a.name}>
                              <span className="font-mono text-text">{a.name}</span>
                              {a.required ? ' (required)' : ''}
                              {i < p.arguments.length - 1 ? ', ' : ''}
                            </span>
                          ))}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              )}

              {view === 'resources' && (
                <ul>
                  {data.resources.map((r) => (
                    <li key={r.uri} className="border-b border-line py-2.5 last:border-b-0">
                      <p className="text-sm font-medium">{r.name}</p>
                      <p className="break-all font-mono text-xs text-muted">{r.uri}</p>
                      {r.description && <p className="max-w-[68ch] text-sm text-muted">{r.description}</p>}
                    </li>
                  ))}
                </ul>
              )}

              {view === 'instructions' && (
                <div>
                  <p className="mb-2 text-sm text-muted">The server asks for this text to be added to the model's system prompt.</p>
                  <pre className="max-h-[50dvh] overflow-auto whitespace-pre-wrap rounded-control border border-line bg-sunken p-3 font-mono text-xs">{data.instructions}</pre>
                </div>
              )}
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
