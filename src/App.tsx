import { useCallback, useEffect, useRef, useState } from 'react';
import { ChatPlusIn, Download, Settings as SettingsIcon, SidebarExpand, ViewColumns2, WarningTriangle } from 'iconoir-react';
import * as api from './api';
import { ordered, type AppState, type Item, type McpConfig, type McpServer, type OtlpSettings, type Session, type Settings } from './types';
import { Rail } from './components/Rail';
import { AddDialog } from './components/AddDialog';
import { SettingsDialog } from './components/SettingsDialog';
import { createTraceBuilder, toOtlp, type Trace } from './trace';
import { Transcript } from './components/Transcript';
import { ToolsDialog } from './components/ToolsDialog';
import { ConnectDialog } from './components/ConnectDialog';
import { UpdateBar } from './components/UpdateBar';
import { CompareDialog } from './components/CompareDialog';
import { sessionMarkdown } from './exportMarkdown';
import { Composer, type ComposerHandle } from './components/Composer';
import { ALT, ALT_KEY, SHIFT_ALT_KEY } from './platform';

const SESSIONS_KEY = 'ostler.sessions';

function loadSessions(): Session[] {
  try {
    return JSON.parse(localStorage.getItem(SESSIONS_KEY) || '[]');
  } catch {
    return [];
  }
}

function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((c) => (c?.type === 'text' ? c.text : c?.type ? `[${c.type}]` : JSON.stringify(c))).join('\n');
  }
  return content == null ? '' : JSON.stringify(content, null, 2);
}

export function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [loadError, setLoadError] = useState('');
  // index.html shows the splash until the first state (or the error) is in.
  useEffect(() => {
    if (state || loadError) (window as { ostlerReady?: () => void }).ostlerReady?.();
  }, [state, loadError]);
  const [notice, setNotice] = useState('');
  const [sessions, setSessions] = useState<Session[]>(loadSessions);
  const [activeId, setActiveId] = useState('');
  const [running, setRunning] = useState(false);
  const [draft, setDraft] = useState('');
  const [status, setStatus] = useState<Record<string, string>>({});
  const [dialog, setDialog] = useState<{ editing: McpServer | null } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [railOpen, setRailOpen] = useState(false);
  const [railHidden, setRailHidden] = useState(() => {
    try {
      return localStorage.getItem('ostler.railHidden') === '1';
    } catch {
      return false;
    }
  });
  const setHidden = useCallback((hidden: boolean) => {
    setRailHidden(hidden);
    setRailOpen(false);
    try {
      localStorage.setItem('ostler.railHidden', hidden ? '1' : '0');
    } catch {
      /* lasts for this visit only */
    }
  }, []);
  const hideRail = useCallback(() => {
    if (window.matchMedia('(min-width: 768px)').matches) setHidden(true);
    else setRailOpen(false);
  }, [setHidden]);
  // On a wide window this un-hides the rail; on a narrow one it opens it as an overlay.
  const showRail = useCallback(() => {
    if (window.matchMedia('(min-width: 768px)').matches) setHidden(false);
    else setRailOpen(true);
  }, [setHidden]);
  const [toolsFor, setToolsFor] = useState<McpServer | null>(null);
  // The trace of the run in progress, redrawn as events arrive; the open state carries over to the final row.
  const [liveTrace, setLiveTrace] = useState<Trace | null>(null);
  const liveOpenRef = useRef(false);
  const [comparing, setComparing] = useState(false);
  const [toolCounts, setToolCounts] = useState<Record<string, number>>({});
  const [seenTools, setSeenTools] = useState<string[]>([]);
  const noteCount = useCallback((name: string, count: number) => setToolCounts((c) => ({ ...c, [name]: count })), []);
  const abortRef = useRef<AbortController | null>(null);
  // The run in progress and the session it belongs to, for adding text to it.
  const runRef = useRef<{ runId: string; sid: string } | null>(null);
  const composer = useRef<ComposerHandle>(null);

  useEffect(() => {
    api.getState().then(setState).catch((e) => setLoadError(e.message));
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(SESSIONS_KEY, JSON.stringify(sessions.slice(0, 30)));
    } catch {
      /* storage full: history is kept for this visit only */
    }
  }, [sessions]);

  const servers = ordered(state?.servers ?? []);
  const groups = [...new Set(servers.map((s) => s.group).filter((g): g is string => !!g))];
  const active = sessions.find((s) => s.id === activeId) || null;

  const saveSeq = useRef(0);
  const commitServers = useCallback((next: McpServer[]) => {
    setState((s) => (s ? { ...s, servers: next } : s));
    const mine = ++saveSeq.current;
    return api
      .saveServers(next)
      .then((r) => {
        // Take the backend's view (it decides signedIn), unless a newer save is already on its way.
        if (mine === saveSeq.current) setState((s) => (s ? { ...s, servers: r.servers } : s));
      })
      .catch((e) => setNotice(`Could not save your servers. ${e.message}`));
  }, []);

  const [needsAuth, setNeedsAuth] = useState<Record<string, boolean>>({});
  const flagNeedsAuth = useCallback((name: string) => setNeedsAuth((m) => ({ ...m, [name]: true })), []);

  // The Connect dialog follows the live server entry by id, so it sees a sign-in land.
  const [connectId, setConnectId] = useState<string | null>(null);
  const signIn = useCallback((server: McpServer) => {
    setToolsFor(null);
    setConnectId(server.id);
  }, []);
  const connectFor = connectId ? servers.find((s) => s.id === connectId) || null : null;
  const takeServers = useCallback((next: McpServer[]) => {
    setState((s) => (s ? { ...s, servers: next } : s));
    setNeedsAuth({});
  }, []);

  // Coming back from the sign-in tab: pick up the new signed-in state.
  useEffect(() => {
    const onFocus = () => {
      api.getState().then((fresh) => setState((s) => (s ? { ...s, servers: fresh.servers } : fresh))).catch(() => {});
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);

  const toggle = useCallback(
    (id: string) => commitServers(servers.map((s) => (s.id === id ? { ...s, enabled: !s.enabled } : s))),
    [servers, commitServers],
  );
  const toggleSet = useCallback(
    (group: string) => {
      const allOn = servers.filter((s) => s.group === group).every((s) => s.enabled);
      commitServers(servers.map((s) => (s.group === group ? { ...s, enabled: !allOn } : s)));
    },
    [servers, commitServers],
  );
  const allOff = useCallback(() => commitServers(servers.map((s) => ({ ...s, enabled: false }))), [servers, commitServers]);

  const addServers = (items: { name: string; config: McpConfig; group?: string }[]) => {
    const names = new Set(servers.map((s) => s.name));
    const added: McpServer[] = [];
    for (const item of items) {
      let name = item.name;
      for (let n = 2; names.has(name); n++) name = `${item.name}-${n}`;
      names.add(name);
      // One at a time is a deliberate pick, so switch it on. A batch stays off.
      added.push({ id: crypto.randomUUID(), name, enabled: items.length === 1, config: item.config, ...(item.group ? { group: item.group } : {}) });
    }
    const saved = commitServers([...servers, ...added]);
    // A single remote server: check it straight away, so a sign-in is offered before the first turn.
    const one = added.length === 1 ? added[0] : null;
    if (one && 'url' in one.config && one.config.url && one.config.type !== 'sse') {
      saved.then(() =>
        api
          .inspect(one.name)
          .then((found) => noteCount(one.name, found.tools.length))
          .catch((e) => {
            // It wants credentials: go straight to Connect rather than leave a warning to find.
            if (!e.needsAuth) return;
            flagNeedsAuth(one.name);
            setConnectId(one.id);
          }),
      );
    }
  };

  const updateServer = (id: string, name: string, config: McpConfig, group: string) => {
    // New headers or URL: forget the old "needs sign-in" verdict until the server says so again.
    const before = servers.find((s) => s.id === id);
    if (before) {
      setNeedsAuth(({ [before.name]: _old, ...rest }) => rest);
      setStatus(({ [before.name]: _st, ...rest }) => rest);
    }
    return commitServers(servers.map((s) => (s.id === id ? { id: s.id, enabled: s.enabled, name, config, ...(group ? { group } : {}) } : s)));
  };

  const saveOtlp = (otlp: OtlpSettings) =>
    api.saveOtlp(otlp).then((r) => setState((s) => (s ? { ...s, otlp: r.otlp } : s)));

  const sendTrace = useCallback(
    async (trace: Trace) => {
      const sessionId = String(trace.spans.find((s) => s.kind === 'run')?.attrs['gen_ai.conversation.id'] || '');
      await api.sendTraces(toOtlp(trace, { version: __OSTLER_VERSION__, sessionId }));
    },
    [],
  );

  const saveSettings = (settings: Settings) => {
    setState((s) => (s ? { ...s, settings } : s));
    api.saveSettings(settings).catch((e) => setNotice(`Could not save settings. ${e.message}`));
  };

  const newSession = useCallback(() => {
    if (running) return;
    setActiveId('');
    setStatus({});
    setDraft('');
    composer.current?.focus();
  }, [running]);

  const stop = useCallback(() => abortRef.current?.abort(), []);

  const setModel = (model: string) => {
    if (state) saveSettings({ ...state.settings, model });
  };

  // Text typed while a run is working goes into that run. claude reads it when
  // the step it is on finishes, usually at the next tool call.
  const addToRun = async (text: string) => {
    const run = runRef.current;
    try {
      if (!run) throw new Error('The run has not started yet.');
      await api.addToRun(run.runId, text);
      setSessions((prev) =>
        prev.map((s) => (s.id === run.sid ? { ...s, items: [...s.items, { kind: 'user', text, servers: [], added: true }], updated: Date.now() } : s)),
      );
    } catch {
      // Too late or too early for this run: hand the text back rather than lose it.
      composer.current?.restore(text);
      setNotice('That could not be added to the run. It is back in the message box, so send it when the run ends.');
    }
  };

  const send = async (prompt: string) => {
    if (running || !state) return;
    const enabled = servers.filter((s) => s.enabled).map((s) => s.name);
    let sid = activeId;
    let claudeId = active?.claudeId;
    if (!active) {
      sid = crypto.randomUUID();
      claudeId = undefined;
      const fresh: Session = { id: sid, title: prompt.slice(0, 64), items: [], updated: Date.now() };
      setSessions((prev) => [fresh, ...prev]);
      setActiveId(sid);
    }
    const patch = (fn: (s: Session) => Session) =>
      setSessions((prev) => prev.map((s) => (s.id === sid ? { ...fn(s), updated: Date.now() } : s)));
    const push = (item: Item) => patch((s) => ({ ...s, items: [...s.items, item] }));

    push({ kind: 'user', text: prompt, servers: enabled });
    setRunning(true);
    setDraft('');
    setNotice('');
    const controller = new AbortController();
    abortRef.current = controller;
    let gotResult = false;
    const tracer = createTraceBuilder();
    liveOpenRef.current = false;
    let lastLive = 0;

    const onEvent = (ev: Record<string, any>) => {
      tracer.add(ev);
      // Redraw the live waterfall a few times a second, not on every token.
      const now = Date.now();
      if (now - lastLive > 300) {
        lastLive = now;
        setLiveTrace(tracer.build());
      }
      switch (ev.type) {
        case 'ostler_start':
          if (ev.runId) runRef.current = { runId: ev.runId, sid };
          break;
        case 'system':
          if (ev.subtype === 'init') {
            if (Array.isArray(ev.mcp_servers)) {
              setStatus(Object.fromEntries(ev.mcp_servers.map((m: any) => [m.name, m.status])));
            }
            if (Array.isArray(ev.tools)) {
              const mcp: string[] = ev.tools.filter((t: unknown) => typeof t === 'string' && t.startsWith('mcp__'));
              setSeenTools(mcp);
              const counts: Record<string, number> = {};
              for (const t of mcp) counts[t.split('__')[1]] = (counts[t.split('__')[1]] || 0) + 1;
              setToolCounts((c) => ({ ...c, ...counts }));
            }
            if (ev.session_id) patch((s) => ({ ...s, claudeId: ev.session_id }));
          }
          break;
        case 'stream_event': {
          const e = ev.event;
          if (ev.parent_tool_use_id) break;
          if (e?.type === 'message_start') setDraft('');
          if (e?.type === 'content_block_delta' && e.delta?.type === 'text_delta') setDraft((d) => d + e.delta.text);
          break;
        }
        case 'assistant': {
          setDraft('');
          for (const block of ev.message?.content || []) {
            if (block.type === 'text' && block.text?.trim()) push({ kind: 'assistant', text: block.text });
            if (block.type === 'tool_use') push({ kind: 'tool', id: block.id, name: block.name, input: block.input });
          }
          break;
        }
        case 'user': {
          const content = ev.message?.content;
          if (ev.isReplay || !Array.isArray(content)) break;
          for (const block of content) {
            if (block.type !== 'tool_result') continue;
            patch((s) => ({
              ...s,
              items: s.items.map((it) =>
                it.kind === 'tool' && it.id === block.tool_use_id
                  ? { ...it, result: resultText(block.content), isError: !!block.is_error }
                  : it,
              ),
            }));
          }
          break;
        }
        case 'result':
          gotResult = true;
          setDraft('');
          if (ev.session_id) patch((s) => ({ ...s, claudeId: ev.session_id }));
          if (ev.is_error) {
            const text = typeof ev.result === 'string' && ev.result ? ev.result : `The run ended early (${ev.subtype || 'error'}).`;
            patch((s) => {
              const last = s.items[s.items.length - 1];
              return last?.kind === 'assistant' && last.text.trim() === text.trim()
                ? { ...s, items: [...s.items.slice(0, -1), { kind: 'error', text }] }
                : { ...s, items: [...s.items, { kind: 'error', text }] };
            });
          }
          push({ kind: 'meta', costUsd: ev.total_cost_usd, ms: ev.duration_ms, turns: ev.num_turns });
          break;
        case 'ostler_error':
          gotResult = true;
          push({ kind: 'error', text: ev.message });
          break;
        case 'ostler_exit':
          if (!gotResult && !controller.signal.aborted) {
            push({ kind: 'error', text: ev.stderr || `claude stopped with exit code ${ev.code ?? ev.signal}. Run it once in a terminal to check you are signed in.` });
          }
          break;
      }
    };

    try {
      await api.chat({ prompt, sessionId: claudeId, enabled }, onEvent, controller.signal);
    } catch (err) {
      if (controller.signal.aborted) push({ kind: 'meta', note: 'Stopped' });
      else push({ kind: 'error', text: (err as Error).message });
    } finally {
      const trace = tracer.build();
      setLiveTrace(null);
      if (trace) {
        push({ kind: 'trace', trace, ...(liveOpenRef.current ? { open: true } : {}) });
        if (state.otlp.auto && state.otlp.endpoint) {
          sendTrace(trace).catch((e) => setNotice(`The trace was not sent to the collector. ${(e as Error).message}`));
        }
      }
      setRunning(false);
      setDraft('');
      abortRef.current = null;
      runRef.current = null;
    }
  };

  // Shift+Option+1..9 toggles a whole set. Option+1..9 toggles a server, Option+0 switches all off, Option+N starts a new session.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && running && !dialog && !settingsOpen) return stop();
      if (!e.altKey || e.metaKey || e.ctrlKey || dialog || settingsOpen || toolsFor) return;
      const digit = /^Digit(\d)$/.exec(e.code)?.[1];
      if (digit && digit !== '0' && e.shiftKey) {
        if (groups[Number(digit) - 1]) {
          e.preventDefault();
          toggleSet(groups[Number(digit) - 1]);
        }
      } else if (digit === '0') {
        e.preventDefault();
        allOff();
      } else if (digit && servers[Number(digit) - 1]) {
        e.preventDefault();
        toggle(servers[Number(digit) - 1].id);
      } else if (e.code === 'KeyN') {
        e.preventDefault();
        newSession();
      } else if (e.code === 'KeyB') {
        e.preventDefault();
        if (railHidden) showRail();
        else hideRail();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [servers, groups, toggle, toggleSet, allOff, newSession, running, stop, dialog, settingsOpen, toolsFor, railHidden, showRail, hideRail]);

  if (loadError) {
    return (
      <main className="grid h-full place-items-center p-6">
        <div className="surface max-w-md rounded-panel p-6">
          <h1 className="text-lg font-semibold">Ostler cannot reach its local server</h1>
          <p className="mt-2 text-sm text-muted">{loadError}. Start it with npm start in the ostler folder, then reload this page.</p>
        </div>
      </main>
    );
  }

  const enabledNames = servers.filter((s) => s.enabled).map((s) => s.name);

  return (
    <div className="flex h-[100dvh] flex-col">
      <UpdateBar arch={state?.arch} />
      <div className="flex min-h-0 flex-1">
        <div className={`${railOpen ? 'fixed inset-0 z-20 flex' : 'hidden'} ${railHidden ? '' : 'md:static md:flex md:w-[264px] md:shrink-0'}`}>
          <div className="relative h-full w-full">
            {state ? (
              <Rail
                servers={servers}
                status={status}
                claudeVersion={state.claude.version}
                onToggle={toggle}
                onToggleSet={toggleSet}
                onTools={setToolsFor}
                toolCounts={toolCounts}
                needsAuth={needsAuth}
                onSignIn={signIn}
                onAllOff={allOff}
                onAdd={() => setDialog({ editing: null })}
                onEdit={(server) => setDialog({ editing: server })}
                onRemove={(id) => commitServers(servers.filter((s) => s.id !== id))}
                onHide={hideRail}
              />
            ) : (
              <div className="working h-full border-r border-line bg-rail" aria-busy="true" aria-label="Loading servers" />
            )}
          </div>
        </div>

        <main className="flex min-w-0 flex-1 flex-col bg-bg">
          <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-4 md:px-6">
            <button className={`btn ${railHidden ? '' : 'md:hidden'}`} onClick={showRail} title={`Show the server list (${ALT} B)`}>
              <SidebarExpand width={16} height={16} strokeWidth={1.8} aria-hidden />
              Servers
              <span className="tabular-nums text-muted">{enabledNames.length}</span>
            </button>
            <label htmlFor="session" className="sr-only">Session</label>
            <select
              id="session"
              className="min-w-0 flex-1 truncate bg-transparent py-1 font-medium"
              value={activeId}
              disabled={running}
              onChange={(e) => {
                setActiveId(e.target.value);
                setStatus({});
              }}
            >
              <option value="">New session</option>
              {sessions.map((s) => (
                <option key={s.id} value={s.id}>{s.title}</option>
              ))}
            </select>
            <button
              className="icon-btn"
              disabled={!state}
              aria-label="Compare two setups side by side"
              title="Compare two setups side by side"
              onClick={() => setComparing(true)}
            >
              <ViewColumns2 width={18} height={18} strokeWidth={1.7} aria-hidden />
            </button>
            <button
              className="icon-btn"
              disabled={!active?.items.length}
              aria-label="Export this session as Markdown"
              title="Export this session as Markdown"
              onClick={() => {
                if (!active) return;
                const blob = new Blob([sessionMarkdown(active.title, active.items)], { type: 'text/markdown' });
                const link = document.createElement('a');
                link.href = URL.createObjectURL(blob);
                link.download = `ostler-${active.title.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').slice(0, 48).toLowerCase() || 'session'}.md`;
                link.click();
                setTimeout(() => URL.revokeObjectURL(link.href), 1000);
              }}
            >
              <Download width={18} height={18} strokeWidth={1.7} aria-hidden />
            </button>
            <button className="btn" onClick={newSession} disabled={running || !active} title={`${ALT} N`}>
              <ChatPlusIn width={16} height={16} strokeWidth={1.8} aria-hidden />
              <span className="hidden sm:inline">New session</span>
            </button>
            <button className="icon-btn" onClick={() => setSettingsOpen(true)} aria-label="Run settings">
              <SettingsIcon width={20} height={20} strokeWidth={1.6} aria-hidden />
            </button>
          </header>

          {(notice || (state && !state.claude.version)) && (
            <p role="alert" className="flex items-start gap-2 border-b border-line px-5 py-2 text-sm text-danger md:px-8">
              <WarningTriangle width={16} height={16} strokeWidth={1.8} className="mt-0.5 shrink-0" aria-hidden />
              {notice || `Could not run "${state?.claude.bin}". Install Claude Code or start Ostler with CLAUDE_BIN set to its full path.`}
            </p>
          )}

          {active && active.items.length ? (
            <Transcript
              items={active.items}
              draft={draft}
              running={running}
              collector={!!state?.otlp.endpoint}
              onSendTrace={sendTrace}
              liveTrace={liveTrace}
              onLiveOpen={(open) => (liveOpenRef.current = open)}
            />
          ) : (
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-12 md:px-10">
              <div className="mx-auto max-w-[80ch]">
                <h2 className="text-lg font-semibold tracking-tight">Pick your servers, then ask</h2>
                <p className="mt-2 text-muted">
                  Every message runs <code className="font-mono text-sm">claude -p</code> with exactly the servers switched on in the
                  rail. Your global MCP config is ignored, so what you see here is what the model had.
                </p>
                <dl className="mt-6 grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2 text-sm">
                  <dt><span className="kbd">{ALT_KEY}1</span> to <span className="kbd">{ALT_KEY}9</span></dt>
                  <dd className="text-muted">Switch a server on or off</dd>
                  <dt><span className="kbd">{SHIFT_ALT_KEY}1</span> to <span className="kbd">{SHIFT_ALT_KEY}9</span></dt>
                  <dd className="text-muted">Switch a whole set on or off</dd>
                  <dt><span className="kbd">{ALT_KEY}0</span></dt>
                  <dd className="text-muted">Switch every server off</dd>
                  <dt><span className="kbd">{ALT_KEY}B</span></dt>
                  <dd className="text-muted">Hide or show the server list</dd>
                  <dt><span className="kbd">{ALT_KEY}N</span></dt>
                  <dd className="text-muted">Start a new session</dd>
                  <dt><span className="kbd">Esc</span></dt>
                  <dd className="text-muted">Stop the current run</dd>
                </dl>
              </div>
            </div>
          )}

          <Composer
            ref={composer}
            enabled={enabledNames}
            builtins={state?.settings.builtins ?? true}
            running={running}
            disabled={!state}
            onSend={send}
            onAdd={addToRun}
            model={state?.settings.model ?? ''}
            onModel={setModel}
            onStop={stop}
          />
        </main>
      </div>
      <AddDialog
        open={!!dialog}
        editing={dialog?.editing ?? null}
        existing={servers.map((s) => s.name)}
        groups={groups}
        onClose={() => setDialog(null)}
        onAdd={addServers}
        onUpdate={updateServer}
      />
      <ToolsDialog
        server={toolsFor}
        seen={toolsFor ? seenTools.filter((t) => t.startsWith(`mcp__${toolsFor.name}__`)).map((t) => t.split('__').slice(2).join('__')) : []}
        onClose={() => setToolsFor(null)}
        onCount={noteCount}
        onNeedsAuth={flagNeedsAuth}
        onSignIn={signIn}
      />
      <ConnectDialog server={connectFor} onClose={() => setConnectId(null)} onServers={takeServers} />
      {state && (
        <>
          <CompareDialog
            open={comparing}
            servers={servers}
            model={state.settings.model}
            enabled={enabledNames}
            onClose={() => setComparing(false)}
            onSendTrace={sendTrace}
            collector={!!state.otlp.endpoint}
          />
          <SettingsDialog
            open={settingsOpen}
            settings={state.settings}
            onClose={() => setSettingsOpen(false)}
            onSave={saveSettings}
            otlp={state.otlp}
            onSaveOtlp={saveOtlp}
            servers={servers}
            home={state.home}
            onImport={async (next, settings, keys) => {
              const saved = commitServers(next);
              if (settings) saveSettings(settings);
              setStatus({});
              if (!keys) return;
              // The servers must be stored before their keys can be put on them.
              await saved;
              const r = await api.importVault(keys.vault, keys.passphrase);
              saveSeq.current++;
              setState((s) => (s ? { ...s, servers: r.servers, otlp: r.otlp } : s));
            }}
          />
        </>
      )}
    </div>
  );
}
