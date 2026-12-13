import { useEffect, useState } from 'react';
import * as Switch from '@radix-ui/react-switch';
import {
  CheckCircle,
  Computer,
  EditPencil,
  Filter,
  Internet,
  Key,
  NavArrowDown,
  NavArrowRight,
  Plus,
  Search,
  SidebarCollapse,
  SwitchOff,
  Tools,
  Trash,
  WarningTriangle,
} from 'iconoir-react';
import { describe, isRemote, type McpServer } from '../types';
import { AboutButton } from './AboutButton';
import { ALT } from '../platform';

const STATUS_WORDS: Record<string, string> = {
  connected: 'Connected last turn',
  failed: 'Failed to connect last turn',
  'needs-auth': 'Needs sign-in',
  pending: 'Was still connecting last turn',
};

const COLLAPSED_KEY = 'ostler.collapsedSets';
const icon = { width: 16, height: 16, strokeWidth: 1.7, 'aria-hidden': true } as const;

interface Props {
  servers: McpServer[];
  status: Record<string, string>;
  claudeVersion: string | null;
  onToggle: (id: string) => void;
  onToggleSet: (group: string) => void;
  onTools: (server: McpServer) => void;
  toolCounts: Record<string, number>;
  needsAuth: Record<string, boolean>;
  onSignIn: (server: McpServer) => void;
  onAllOff: () => void;
  onAdd: () => void;
  onEdit: (server: McpServer) => void;
  onRemove: (id: string) => void;
  onHide: () => void;
}

export function Rail(props: Props) {
  const { servers, status, claudeVersion, onToggle, onToggleSet, onTools, toolCounts, needsAuth, onSignIn, onAllOff, onAdd, onEdit, onRemove, onHide } = props;
  const [confirming, setConfirming] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [onlyOn, setOnlyOn] = useState(false);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem(COLLAPSED_KEY) || '{}');
    } catch {
      return {};
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(COLLAPSED_KEY, JSON.stringify(collapsed));
    } catch {
      /* the folded state lasts for this visit only */
    }
  }, [collapsed]);

  const on = servers.filter((s) => s.enabled).length;
  const groups = [...new Set(servers.map((s) => s.group).filter((g): g is string => !!g))];
  const q = query.trim().toLowerCase();
  const narrowing = !!q || onlyOn;
  const matches = (s: McpServer) => (!q || `${s.name} ${s.group || ''}`.toLowerCase().includes(q)) && (!onlyOn || s.enabled);

  const sections = [
    ...groups.map((g) => ({ group: g, members: servers.filter((s) => s.group === g) })),
    { group: '', members: servers.filter((s) => !s.group) },
  ]
    .map((sec) => ({ ...sec, shown: sec.members.filter(matches) }))
    .filter((sec) => sec.members.length && (!narrowing || sec.shown.length));

  const row = (s: McpServer, indent: boolean) => {
    const st = status[s.name];
    const remote = isRemote(s.config);
    const wantsSignIn = remote && !s.signedIn && (st === 'needs-auth' || needsAuth[s.name]);
    const index = servers.indexOf(s);
    const shortcut = index < 9 ? `${ALT} ${index + 1} toggles it.` : '';
    const count = toolCounts[s.name];

    let glyph = remote ? <Internet {...icon} /> : <Computer {...icon} />;
    let glyphLabel = remote ? 'Remote server' : 'Local command';
    let glyphClass = 'text-muted';
    if (st === 'failed' || wantsSignIn) {
      glyph = <WarningTriangle {...icon} />;
      glyphLabel = wantsSignIn ? 'Needs sign-in' : STATUS_WORDS.failed;
      glyphClass = 'text-danger';
    } else if (st === 'connected') {
      glyph = <CheckCircle {...icon} />;
      glyphLabel = STATUS_WORDS.connected;
      glyphClass = 'text-accent';
    } else if (s.signedIn) {
      glyph = <Key {...icon} />;
      glyphLabel = s.authKind === 'key' ? 'Key saved' : 'Signed in';
    } else if (st) {
      glyphLabel = STATUS_WORDS[st] || st;
    }

    return (
      <li
        key={s.id}
        className={`group flex min-h-[44px] items-center gap-2 rounded-chip pr-2 focus-within:bg-sunken hover:bg-sunken md:min-h-[32px] ${indent ? 'pl-7' : 'pl-2'}`}
      >
        <span className={`shrink-0 ${glyphClass}`} title={glyphLabel} role="img" aria-label={glyphLabel}>
          {glyph}
        </span>
        <label
          htmlFor={`sw-${s.id}`}
          className={`min-w-0 flex-1 cursor-pointer truncate text-sm ${s.enabled ? 'font-medium text-text' : 'text-muted'}`}
          title={`${describe(s.config)}${shortcut ? `\n${shortcut}` : ''}`}
        >
          {s.name}
        </label>

        {confirming === s.id ? (
          <>
            <button
              className="btn min-h-[26px] px-2 text-xs text-danger"
              onClick={() => {
                setConfirming(null);
                onRemove(s.id);
              }}
            >
              Remove
            </button>
            <button className="btn btn-quiet min-h-[26px] px-2 text-xs" onClick={() => setConfirming(null)}>
              Keep
            </button>
          </>
        ) : (
          <>
            <span className="flex items-center md:hidden md:group-focus-within:flex md:group-hover:flex">
              <button className="icon-btn h-7 w-7" onClick={() => onEdit(s)} aria-label={`Edit ${s.name}`} title="Edit">
                <EditPencil {...icon} />
              </button>
              {remote && !wantsSignIn && (
                <button className="icon-btn h-7 w-7" onClick={() => onSignIn(s)} aria-label={`Sign-in and keys for ${s.name}`} title="Sign-in and keys">
                  <Key {...icon} />
                </button>
              )}
              <button className="icon-btn h-7 w-7" onClick={() => setConfirming(s.id)} aria-label={`Remove ${s.name}`} title="Remove">
                <Trash {...icon} />
              </button>
            </span>
            {wantsSignIn ? (
              <button className="btn btn-primary min-h-[26px] gap-1 px-2 text-xs" onClick={() => onSignIn(s)}>
                <Key {...icon} width={14} height={14} />
                Connect
              </button>
            ) : (
              <button
                className="icon-btn h-7 w-auto min-w-[28px] gap-1 px-1 text-xs tabular-nums"
                onClick={() => onTools(s)}
                aria-label={count != null ? `${s.name}: ${count} tools. Show what it gives the model` : `Show what ${s.name} gives the model`}
                title="Tools, prompts and instructions"
              >
                <Tools {...icon} />
                {count != null && count}
              </button>
            )}
          </>
        )}

        <Switch.Root
          id={`sw-${s.id}`}
          className="switch switch-sm"
          checked={s.enabled}
          onCheckedChange={() => onToggle(s.id)}
          aria-label={`Load ${s.name} on the next turn`}
        >
          <Switch.Thumb className="switch-thumb" />
        </Switch.Root>
      </li>
    );
  };

  return (
    <aside className="flex h-full min-h-0 w-full flex-col border-r border-line bg-rail" aria-label="MCP servers">
      <div className="flex h-12 shrink-0 items-center gap-1 border-b border-line pl-4 pr-2">
        <img src="/favicon.svg" alt="" width={18} height={18} className="mr-1.5" />
        <h1 className="text-[0.9375rem] font-semibold tracking-tight">Ostler</h1>
        <p className="min-w-0 flex-1 truncate pl-2 font-mono text-[0.6875rem] tabular-nums text-faint" aria-live="polite">
          {servers.length ? `${on}/${servers.length} on` : ''}
        </p>
        <button className="icon-btn" onClick={() => setOnlyOn((v) => !v)} aria-pressed={onlyOn} aria-label="Show only servers that are on" title="Show only servers that are on" style={onlyOn ? { background: 'var(--color-accent-soft)', color: 'var(--color-accent)' } : undefined}>
          <Filter {...icon} />
        </button>
        <button className="icon-btn disabled:opacity-40" onClick={onAllOff} disabled={!on} aria-label="Switch every server off" title={`Switch every server off (${ALT} 0)`}>
          <SwitchOff {...icon} />
        </button>
        <button className="icon-btn" onClick={onHide} aria-label="Hide the server list" title={`Hide the server list (${ALT} B)`}>
          <SidebarCollapse {...icon} />
        </button>
      </div>

      <div className="flex gap-2 px-3 pb-2 pt-3">
        {servers.length > 6 ? (
          <div className="relative min-w-0 flex-1">
            <Search {...icon} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
            <input
              className="field min-h-[32px] py-1 pl-8"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter servers"
              aria-label="Filter servers"
            />
          </div>
        ) : (
          <span className="flex-1" />
        )}
        <button className={`btn btn-primary ${servers.length > 6 ? '' : 'w-full'}`} onClick={onAdd}>
          <Plus {...icon} />
          Add{servers.length > 6 ? '' : ' server'}
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
        {servers.length === 0 && (
          <p className="px-2.5 py-5 text-sm text-muted">
            Add a server by pasting its URL or command. Whatever you switch on here is loaded for the next message, and nothing else is.
          </p>
        )}
        {servers.length > 0 && sections.length === 0 && (
          <p className="px-2.5 py-5 text-sm text-muted">
            {onlyOn && !q ? 'Nothing is switched on.' : `No server matches "${query.trim()}".`}
          </p>
        )}

        {sections.map((sec, si) => {
          const membersOn = sec.members.filter((m) => m.enabled).length;
          const folded = !!sec.group && !!collapsed[sec.group] && !narrowing;
          const gi = groups.indexOf(sec.group);
          return (
            <section key={sec.group || '-'} className={si ? 'mt-1 border-t border-line pt-1' : ''} aria-label={sec.group || 'Servers not in a set'}>
              {sec.group ? (
                <div className="flex min-h-[44px] items-center gap-1 pr-2 md:min-h-[34px]">
                  <button
                    className="flex min-w-0 flex-1 items-center gap-1.5 rounded-chip py-1 pl-1.5 text-left"
                    onClick={() => setCollapsed((c) => ({ ...c, [sec.group]: !c[sec.group] }))}
                    aria-expanded={!folded}
                    title={gi < 9 ? `Shift ${ALT} ${gi + 1} switches the whole set` : undefined}
                  >
                    {folded ? <NavArrowRight {...icon} /> : <NavArrowDown {...icon} />}
                    <span className="truncate text-sm font-semibold">{sec.group}</span>
                    <span className="shrink-0 text-xs tabular-nums text-muted">
                      {membersOn}/{sec.members.length}
                    </span>
                  </button>
                  <Switch.Root
                    className="switch switch-sm"
                    checked={membersOn === sec.members.length}
                    onCheckedChange={() => onToggleSet(sec.group)}
                    aria-label={`Switch the whole ${sec.group} set ${membersOn === sec.members.length ? 'off' : 'on'}`}
                  >
                    <Switch.Thumb className="switch-thumb" />
                  </Switch.Root>
                </div>
              ) : (
                groups.length > 0 && <p className="px-2.5 pb-0.5 pt-1.5 text-xs font-medium text-muted">Not in a set</p>
              )}
              {!folded && <ul>{(narrowing ? sec.shown : sec.members).map((s) => row(s, !!sec.group))}</ul>}
            </section>
          );
        })}
      </div>

      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-t border-line pl-4 pr-2">
        <span className={`truncate font-mono text-[0.6875rem] ${claudeVersion ? 'text-faint' : 'text-danger'}`} title={claudeVersion || undefined}>
          {claudeVersion ? `claude ${claudeVersion.split(' ')[0]}` : 'claude not found'}
        </span>
        <AboutButton />
      </div>
    </aside>
  );
}
