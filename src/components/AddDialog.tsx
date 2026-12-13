import { useEffect, useMemo, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { Check, Computer, Internet, OpenNewWindow, Search, Xmark } from 'iconoir-react';
import { POPULAR, type CatalogEntry } from '../catalog';
import { discover } from '../api';
import { describe, isRemote, type FoundServer, type McpConfig, type McpServer } from '../types';

type Tab = 'find' | 'own' | 'paste' | 'mac';
const TABS: { id: Tab; label: string }[] = [
  { id: 'find', label: 'Find' },
  { id: 'own', label: 'Your own' },
  { id: 'paste', label: 'Paste JSON' },
  { id: 'mac', label: 'On this computer' },
];

interface Form {
  name: string;
  group: string;
  transport: 'stdio' | 'http' | 'sse';
  commandLine: string;
  envText: string;
  url: string;
  headersText: string;
}

const EMPTY: Form = { name: '', group: '', transport: 'stdio', commandLine: '', envText: '', url: '', headersText: '' };
const NAME_RE = /^[A-Za-z0-9_-]{1,64}$/;

const quote = (s: string) => (/[\s"']/.test(s) ? `"${s.replace(/"/g, '\\"')}"` : s);

function toForm(name: string, config: McpConfig): Form {
  if (isRemote(config)) {
    return {
      ...EMPTY,
      name,
      transport: config.type === 'sse' ? 'sse' : 'http',
      url: config.url,
      headersText: Object.entries(config.headers || {}).map(([k, v]) => `${k}: ${v}`).join('\n'),
    };
  }
  return {
    ...EMPTY,
    name,
    transport: 'stdio',
    commandLine: [config.command, ...(config.args || [])].map(quote).join(' '),
    envText: Object.entries(config.env || {}).map(([k, v]) => `${k}=${v}`).join('\n'),
  };
}

/** Split a command line the way a shell would, without running one. */
function splitCommand(line: string): string[] {
  const out: string[] = [];
  const re = /"((?:\\.|[^"\\])*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) out.push(m[1] !== undefined ? m[1].replace(/\\(.)/g, '$1') : m[2] ?? m[3]);
  return out;
}

function pairs(text: string, sep: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    const at = line.indexOf(sep);
    if (!line || at < 1) continue;
    out[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  return out;
}

function fromForm(form: Form): McpConfig {
  if (form.transport === 'stdio') {
    const [command, ...args] = splitCommand(form.commandLine);
    const env = pairs(form.envText, '=');
    return { command, args, ...(Object.keys(env).length ? { env } : {}) };
  }
  const headers = pairs(form.headersText, ':');
  return { type: form.transport, url: form.url.trim(), ...(Object.keys(headers).length ? { headers } : {}) };
}

/** Turn one pasted line, a URL or a command, into a named server. */
export function parseQuick(text: string): { name: string; config: McpConfig } | null {
  const line = text.trim();
  if (!line) return null;
  const clean = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'server';

  if (/^https?:\/\//i.test(line)) {
    let url: URL;
    try {
      url = new URL(line);
    } catch {
      return null;
    }
    const labels = url.hostname.split('.').filter((l) => !['mcp', 'api', 'www'].includes(l));
    const local = /^[\d.]+$|^localhost$|^\[/.test(url.hostname);
    const fromPath = url.pathname.split('/').filter((p) => p && !['mcp', 'sse', 'v1'].includes(p))[0];
    const name = clean(local ? fromPath || 'local' : labels.length > 1 ? labels[labels.length - 2] : labels[0] || url.hostname);
    return { name, config: { type: /\/sse\/?$/.test(url.pathname) ? 'sse' : 'http', url: line } };
  }

  const [command, ...args] = splitCommand(line);
  if (!command || /^[{[]/.test(line)) return null;
  // The package or script is the first argument that is not a flag.
  const subject = args.find((a) => !a.startsWith('-')) || command;
  const base = (subject.split('/').pop() || subject).replace(/@[^@/]*$/, '').replace(/\.(m?js|py|ts)$/, '');
  const name = clean(base.replace(/^(mcp-server-|server-|mcp-)/, '').replace(/(-mcp-server|-mcp|-server)$/, '') || base);
  return { name, config: { command, args } };
}

function parsePasted(text: string): { name: string; config: McpConfig }[] {
  const json = JSON.parse(text);
  const map = json.mcpServers && typeof json.mcpServers === 'object' ? json.mcpServers : json;
  if (map.command || map.url) throw new Error('That is a single server without a name. Wrap it like {"my-server": { ... }}.');
  const out = Object.entries(map)
    .filter(([, c]) => c && typeof c === 'object' && ((c as any).command || (c as any).url))
    .map(([name, config]) => ({ name: name.replace(/[^A-Za-z0-9_-]/g, '_'), config: config as McpConfig }));
  if (!out.length) throw new Error('No servers found. Each entry needs a "command" or a "url".');
  return out;
}

interface Props {
  open: boolean;
  editing: McpServer | null;
  existing: string[];
  groups: string[];
  onClose: () => void;
  onAdd: (items: { name: string; config: McpConfig; group?: string }[]) => void;
  onUpdate: (id: string, name: string, config: McpConfig, group: string) => void;
}

export function AddDialog({ open, editing, existing, groups, onClose, onAdd, onUpdate }: Props) {
  const [tab, setTab] = useState<Tab>('find');
  const [form, setForm] = useState<Form>(EMPTY);
  const [formHint, setFormHint] = useState('');
  const [errors, setErrors] = useState<Partial<Record<keyof Form, string>>>({});

  useEffect(() => {
    if (!open) return;
    setErrors({});
    setFormHint('');
    if (editing) {
      setTab('own');
      setForm({ ...toForm(editing.name, editing.config), group: editing.group || '' });
    } else {
      setTab('find');
      setForm(EMPTY);
    }
  }, [open, editing]);

  const taken = useMemo(() => new Set(existing.filter((n) => n !== editing?.name)), [existing, editing]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const next: typeof errors = {};
    const name = form.name.trim();
    if (!NAME_RE.test(name)) next.name = 'Use letters, numbers, hyphens and underscores, with no spaces.';
    else if (taken.has(name)) next.name = `You already have a server called ${name}.`;
    if (form.transport === 'stdio') {
      if (!form.commandLine.trim()) next.commandLine = 'Enter the command that starts the server.';
      else if (/<[^>]+>/.test(form.commandLine)) next.commandLine = 'Replace the <placeholder> with a real value.';
    } else if (!/^https?:\/\//.test(form.url.trim())) next.url = 'Enter the full URL, starting with https://';
    setErrors(next);
    if (Object.keys(next).length) return;
    const config = fromForm(form);
    const group = form.group.trim();
    if (editing) onUpdate(editing.id, name, config, group);
    else onAdd([{ name, config, group }]);
    onClose();
  };

  const review = (entry: CatalogEntry) => {
    setForm(toForm(entry.name, entry.config));
    setFormHint(entry.needs?.length ? `${entry.title} needs: ${entry.needs.join(', ')}. Fill it in below.` : '');
    setErrors({});
    setTab('own');
  };

  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => ({ ...f, [key]: value }));

  const [quick, setQuick] = useState('');
  const [quickError, setQuickError] = useState('');
  const quickAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseQuick(quick);
    if (!parsed) return setQuickError('Paste a URL starting with https:// or the command that starts the server.');
    onAdd([parsed]);
    setQuick('');
    onClose();
  };

  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="dialog-panel" aria-describedby={undefined}>
          <div className="mb-3 flex items-center justify-between">
            <Dialog.Title className="text-lg font-semibold tracking-tight">
              {editing ? `Edit ${editing.name}` : 'Add a server'}
            </Dialog.Title>
            <Dialog.Close className="icon-btn" aria-label="Close">
              <Xmark width={20} height={20} strokeWidth={1.8} aria-hidden />
            </Dialog.Close>
          </div>

          {!editing && (
            <form onSubmit={quickAdd} className="mb-4">
              <label className="label" htmlFor="q-add">Paste a URL or a command</label>
              <div className="flex gap-2">
                <input
                  id="q-add"
                  className="field font-mono"
                  value={quick}
                  onChange={(e) => {
                    setQuick(e.target.value);
                    setQuickError('');
                  }}
                  placeholder="https://mcp.example.com/mcp   or   npx -y some-mcp-server"
                  spellCheck={false}
                  autoFocus
                />
                <button type="submit" className="btn btn-primary shrink-0" disabled={!quick.trim()}>
                  Add server
                </button>
              </div>
              {quickError ? (
                <p className="hint text-danger">{quickError}</p>
              ) : (
                <p className="hint">That is all most servers need. If a URL wants a sign-in, Ostler offers it straight after.</p>
              )}
            </form>
          )}

          {!editing && (
            <div role="tablist" aria-label="Ways to add a server" className="mb-4 inline-flex rounded-control border border-line bg-sunken p-0.5">
              {TABS.map((t) => (
                <button
                  key={t.id}
                  role="tab"
                  aria-selected={tab === t.id}
                  onClick={() => setTab(t.id)}
                  className={`min-h-[30px] rounded-[8px] px-3 text-sm font-medium ${tab === t.id ? 'bg-strong text-text' : 'text-muted'}`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          )}

          {tab === 'find' && <FindTab existing={existing} onAdd={onAdd} onReview={review} />}

          {tab === 'own' && (
            <form onSubmit={submit} noValidate className="space-y-4">
              {formHint && <p className="rounded-control bg-sunken px-3 py-2 text-sm text-text">{formHint}</p>}
              <div>
                <label className="label" htmlFor="f-name">Name</label>
                <input id="f-name" className="field" value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="dash0" spellCheck={false} aria-invalid={!!errors.name} />
                {errors.name ? <p className="hint text-danger">{errors.name}</p> : <p className="hint">Tools show up as mcp__{form.name || 'name'}__tool.</p>}
              </div>

              <div>
                <label className="label" htmlFor="f-group">Set</label>
                <input id="f-group" className="field" list="f-groups" value={form.group} onChange={(e) => set('group', e.target.value)} placeholder="PagerDuty" maxLength={40} />
                <datalist id="f-groups">
                  {groups.map((g) => (
                    <option key={g} value={g} />
                  ))}
                </datalist>
                <p className="hint">Optional. Servers in the same set get one switch that flips them all.</p>
              </div>

              <div>
                <span className="label" id="f-transport">How it runs</span>
                <div role="radiogroup" aria-labelledby="f-transport" className="inline-flex rounded-control border border-line bg-sunken p-0.5">
                  {([['stdio', 'Local command'], ['http', 'Remote (HTTP)'], ['sse', 'Remote (SSE)']] as const).map(([v, l]) => (
                    <button key={v} type="button" role="radio" aria-checked={form.transport === v} onClick={() => set('transport', v)}
                      className={`min-h-[30px] rounded-[8px] px-3 text-sm font-medium ${form.transport === v ? 'bg-strong text-text' : 'text-muted'}`}>
                      {l}
                    </button>
                  ))}
                </div>
              </div>

              {form.transport === 'stdio' ? (
                <>
                  <div>
                    <label className="label" htmlFor="f-cmd">Command</label>
                    <input id="f-cmd" className="field font-mono" value={form.commandLine} onChange={(e) => set('commandLine', e.target.value)} placeholder="npx -y @acme/mcp-server --flag" spellCheck={false} aria-invalid={!!errors.commandLine} />
                    {errors.commandLine && <p className="hint text-danger">{errors.commandLine}</p>}
                  </div>
                  <div>
                    <label className="label" htmlFor="f-env">Environment variables</label>
                    <textarea id="f-env" className="field font-mono" rows={3} value={form.envText} onChange={(e) => set('envText', e.target.value)} placeholder={'API_TOKEN=abc123\nREGION=eu'} spellCheck={false} />
                    <p className="hint">One per line, as KEY=value. Keys and tokens show as (saved) once stored; leave that to keep them.</p>
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <label className="label" htmlFor="f-url">URL</label>
                    <input id="f-url" className="field font-mono" value={form.url} onChange={(e) => set('url', e.target.value)} placeholder="https://mcp.example.com/mcp" spellCheck={false} aria-invalid={!!errors.url} />
                    {errors.url && <p className="hint text-danger">{errors.url}</p>}
                  </div>
                  <div>
                    <label className="label" htmlFor="f-headers">Headers</label>
                    <textarea id="f-headers" className="field font-mono" rows={3} value={form.headersText} onChange={(e) => set('headersText', e.target.value)} placeholder="Authorization: Bearer abc123" spellCheck={false} />
                    <p className="hint">One per line, as Name: value. For a sign-in or an API key, leave this empty and use Connect, which keeps the key out of view.</p>
                  </div>
                </>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button type="button" className="btn btn-quiet" onClick={onClose}>Cancel</button>
                <button type="submit" className="btn btn-primary">{editing ? 'Save changes' : 'Add server'}</button>
              </div>
            </form>
          )}

          {tab === 'paste' && <PasteTab onAdd={(items) => { onAdd(items); onClose(); }} />}
          {tab === 'mac' && <MacTab existing={existing} onAdd={onAdd} />}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function EntryRow({ entry, added, onAdd, onReview }: { entry: CatalogEntry; added: boolean; onAdd: () => void; onReview: () => void }) {
  const needsInput = !!entry.needs?.length;
  const Icon = entry.kind === 'remote' ? Internet : Computer;
  return (
    <li className="flex items-start gap-3 border-b border-line py-3 last:border-b-0">
      <Icon width={20} height={20} strokeWidth={1.6} className="mt-0.5 shrink-0 text-muted" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1.5 font-medium">
          <span className="truncate">{entry.title}</span>
          {entry.website && (
            <a href={entry.website} target="_blank" rel="noreferrer" className="text-muted" aria-label={`Open ${entry.title} website`}>
              <OpenNewWindow width={14} height={14} strokeWidth={1.8} aria-hidden />
            </a>
          )}
        </p>
        <p className="line-clamp-2 text-sm text-muted">{entry.description}</p>
        <p className="mt-1 truncate font-mono text-[0.6875rem] text-muted">
          {entry.kind === 'remote' ? 'remote' : 'local'} / {describe(entry.config)}
        </p>
      </div>
      {added ? (
        <span className="flex min-h-[32px] items-center gap-1 text-sm text-muted">
          <Check width={16} height={16} strokeWidth={1.8} aria-hidden /> Added
        </span>
      ) : (
        <button className="btn shrink-0" onClick={needsInput ? onReview : onAdd}>
          {needsInput ? 'Set up' : 'Add'}
        </button>
      )}
    </li>
  );
}

function FindTab({ existing, onAdd, onReview }: { existing: string[]; onAdd: Props['onAdd']; onReview: (e: CatalogEntry) => void }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<CatalogEntry[]>([]);
  const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [error, setError] = useState('');
  const seq = useRef(0);
  const q = query.trim().toLowerCase();

  useEffect(() => {
    if (q.length < 2) {
      setResults([]);
      setState('idle');
      return;
    }
    const mine = ++seq.current;
    setState('loading');
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/registry?q=${encodeURIComponent(q)}`);
        const body = await res.json();
        if (mine !== seq.current) return;
        if (!res.ok) throw new Error(body.error || 'The registry did not answer.');
        setResults(body.results || []);
        setState('idle');
      } catch (err) {
        if (mine !== seq.current) return;
        setError((err as Error).message);
        setState('error');
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [q]);

  const popular = q ? POPULAR.filter((e) => `${e.title} ${e.name} ${e.description}`.toLowerCase().includes(q)) : POPULAR;
  const has = (name: string) => existing.includes(name);

  return (
    <div>
      <div className="relative">
        <Search width={16} height={16} strokeWidth={1.8} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" aria-hidden />
        <input className="field pl-9" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search popular servers and the MCP Registry" aria-label="Search servers" />
      </div>

      {popular.length > 0 && (
        <>
          <h3 className="mt-4 text-sm font-semibold">Popular</h3>
          <ul>
            {popular.map((e) => (
              <EntryRow key={e.name} entry={e} added={has(e.name)} onAdd={() => onAdd([e])} onReview={() => onReview(e)} />
            ))}
          </ul>
        </>
      )}

      {q.length >= 2 && (
        <>
          <h3 className="mt-4 text-sm font-semibold">From the MCP Registry</h3>
          {state === 'loading' && (
            <div aria-busy="true" aria-label="Searching the registry" className="space-y-3 py-3">
              {[0, 1, 2].map((i) => (
                <div key={i} className="working h-10 rounded-control bg-sunken" />
              ))}
            </div>
          )}
          {state === 'error' && <p className="py-3 text-sm text-danger">{error} Check your connection, or add the server by hand under Your own.</p>}
          {state === 'idle' && results.length === 0 && (
            <p className="py-3 text-sm text-muted">Nothing in the registry matches "{query.trim()}". Try the vendor name, or add it by hand under Your own.</p>
          )}
          {state === 'idle' && results.length > 0 && (
            <ul>
              {results.map((e) => (
                <EntryRow key={`${e.registryName}-${e.kind}`} entry={e} added={has(e.name)} onAdd={() => onAdd([e])} onReview={() => onReview(e)} />
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

function PasteTab({ onAdd }: { onAdd: Props['onAdd'] }) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      onAdd(parsePasted(text));
    } catch (err) {
      setError(err instanceof SyntaxError ? 'That is not valid JSON. Check for a missing brace or trailing comma.' : (err as Error).message);
    }
  };
  return (
    <form onSubmit={submit} className="space-y-3">
      <div>
        <label className="label" htmlFor="p-json">Server JSON</label>
        <textarea id="p-json" className="field font-mono" rows={10} value={text} onChange={(e) => { setText(e.target.value); setError(''); }} spellCheck={false}
          placeholder={'{\n  "mcpServers": {\n    "dash0": { "command": "npx", "args": ["-y", "dash0-mcp"] }\n  }\n}'} />
        {error ? <p className="hint text-danger">{error}</p> : <p className="hint">Takes a .mcp.json, a Claude Desktop config, or a bare map of name to server. Every server in it is added, switched off.</p>}
      </div>
      <div className="flex justify-end">
        <button type="submit" className="btn btn-primary" disabled={!text.trim()}>Add from JSON</button>
      </div>
    </form>
  );
}

function MacTab({ existing, onAdd }: { existing: string[]; onAdd: Props['onAdd'] }) {
  const [found, setFound] = useState<FoundServer[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    discover().then((r) => setFound(r.found)).catch((e) => setError(e.message));
  }, []);

  if (error) return <p className="text-sm text-danger">Could not read your existing configs. {error}</p>;
  if (!found) return <div aria-busy="true" className="working h-24 rounded-control bg-sunken" />;
  if (!found.length) return <p className="text-sm text-muted">No servers found in Claude Code, Claude Desktop or the working folder's .mcp.json. Add one under Find or Your own.</p>;

  const fresh = found.filter((f) => !existing.includes(f.name));
  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <p className="text-sm text-muted">Servers already set up in Claude Code and Claude Desktop.</p>
        <button className="btn" disabled={!fresh.length} onClick={() => onAdd(fresh)}>Add all {fresh.length || ''}</button>
      </div>
      <ul>
        {found.map((f, i) => (
          <li key={`${f.name}-${i}`} className="flex items-center gap-3 border-b border-line py-2.5 last:border-b-0">
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{f.name}</p>
              <p className="truncate font-mono text-[0.6875rem] text-muted">{describe(f.config)}</p>
              <p className="truncate text-xs text-muted">{f.source}</p>
            </div>
            {existing.includes(f.name) ? (
              <span className="flex items-center gap-1 text-sm text-muted"><Check width={16} height={16} strokeWidth={1.8} aria-hidden /> Added</span>
            ) : (
              <button className="btn" onClick={() => onAdd([f])}>Add</button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
