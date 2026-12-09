import { Fragment, useState } from 'react';
import * as Switch from '@radix-ui/react-switch';
import { EditPencil, Plus, Trash, WarningTriangle } from 'iconoir-react';
import { describe, isRemote, type McpServer } from '../types';
import { ThemeSwitch } from './ThemeSwitch';

const STATUS_WORDS: Record<string, string> = {
  connected: 'Connected last turn',
  failed: 'Failed to connect',
  'needs-auth': 'Needs sign-in',
  pending: 'Still connecting',
};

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
}

export function Rail({ servers, status, claudeVersion, onToggle, onToggleSet, onTools, toolCounts, needsAuth, onSignIn, onAllOff, onAdd, onEdit, onRemove }: Props) {
  const [confirming, setConfirming] = useState<string | null>(null);
  const on = servers.filter((s) => s.enabled).length;
  const groups = [...new Set(servers.map((s) => s.group).filter((g): g is string => !!g))];

  return (
    <aside className="glass fluted flex h-full min-h-0 w-full flex-col rounded-panel" aria-label="MCP servers">
      <div className="flex items-baseline justify-between px-4 pb-2 pt-4">
        <h1 className="text-lg font-semibold tracking-tight">Pane</h1>
        <p className="text-xs tabular-nums text-muted" aria-live="polite">
          {servers.length ? `${on} of ${servers.length} on` : 'No servers yet'}
        </p>
      </div>

      <div className="flex gap-2 px-4 pb-3">
        <button className="btn btn-primary flex-1" onClick={onAdd}>
          <Plus width={16} height={16} strokeWidth={1.8} aria-hidden />
          Add server
        </button>
        <button className="btn" onClick={onAllOff} disabled={!on} title="Option 0">
          All off
        </button>
      </div>

      <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {servers.length === 0 && (
          <li className="px-2 py-6 text-sm text-muted">
            Add a server from the popular list or paste your own. Anything you switch on here is loaded for the next
            message and nothing else is.
          </li>
        )}
        {servers.map((s, i) => {
          const st = status[s.name];
          const bad = st === 'failed' || st === 'needs-auth';
          const first = servers.findIndex((x) => (x.group || '') === (s.group || '')) === i;
          const members = servers.filter((x) => (x.group || '') === (s.group || ''));
          const membersOn = members.filter((x) => x.enabled).length;
          const gi = s.group ? groups.indexOf(s.group) : -1;
          return (
            <Fragment key={s.id}>
            {first && s.group && (
              <li className={`flex items-center gap-2.5 px-2 pb-1 ${i ? 'mt-3 border-t border-line pt-3' : 'pt-1'}`}>
                <span className="kbd w-9 shrink-0" aria-hidden title={gi < 9 ? `Shift Option ${gi + 1} toggles this set` : undefined}>
                  {gi < 9 ? `⇧⌥${gi + 1}` : ''}
                </span>
                <label htmlFor={`set-${gi}`} className="min-w-0 flex-1 cursor-pointer">
                  <span className="block truncate text-base font-semibold">{s.group}</span>
                  <span className="block text-xs tabular-nums text-muted">{membersOn} of {members.length} on</span>
                </label>
                <Switch.Root
                  id={`set-${gi}`}
                  className="switch"
                  checked={membersOn === members.length}
                  onCheckedChange={() => onToggleSet(s.group!)}
                  aria-label={`Switch the whole ${s.group} set ${membersOn === members.length ? 'off' : 'on'}`}
                >
                  <Switch.Thumb className="switch-thumb" />
                </Switch.Root>
              </li>
            )}
            {first && !s.group && groups.length > 0 && (
              <li className="mt-3 border-t border-line px-2 pb-1 pt-3 text-sm font-semibold text-muted">Not in a set</li>
            )}
            <li className="group rounded-control px-2 pb-0.5 pt-2 focus-within:bg-sunken hover:bg-sunken">
              <div className="flex items-center gap-2.5">
                <span className="kbd w-9 shrink-0" aria-hidden title={i < 9 ? `Option ${i + 1} toggles this server` : undefined}>
                  {i < 9 ? `⌥${i + 1}` : ''}
                </span>
                <label htmlFor={`sw-${s.id}`} className="min-w-0 flex-1 cursor-pointer">
                  <span className={`block truncate font-medium ${s.enabled ? 'text-text' : 'text-muted'}`}>{s.name}</span>
                  <span className="block truncate font-mono text-[0.6875rem] leading-4 text-muted">{describe(s.config)}</span>
                </label>
                <Switch.Root
                  id={`sw-${s.id}`}
                  className="switch"
                  checked={s.enabled}
                  onCheckedChange={() => onToggle(s.id)}
                  aria-label={`Load ${s.name} on the next turn`}
                >
                  <Switch.Thumb className="switch-thumb" />
                </Switch.Root>
              </div>

              <div className="flex min-h-[26px] items-center justify-between pl-[46px]">
                {isRemote(s.config) && !s.signedIn && (st === 'needs-auth' || needsAuth[s.name]) ? (
                  <button className="btn btn-primary min-h-[26px] px-2.5 text-xs" onClick={() => onSignIn(s)}>
                    Sign in
                  </button>
                ) : (
                  <span className={`flex items-center gap-1 text-xs ${bad ? 'text-danger' : 'text-muted'}`}>
                    {bad && <WarningTriangle width={14} height={14} strokeWidth={1.8} aria-hidden />}
                    {st ? STATUS_WORDS[st] || st : s.signedIn ? 'Signed in' : ''}
                  </span>
                )}
                <span className="flex items-center gap-0.5">
                  {confirming !== s.id && (
                    <button className="btn btn-quiet min-h-[26px] px-2 text-xs underline decoration-line underline-offset-4" onClick={() => onTools(s)}>
                      {toolCounts[s.name] != null ? `${toolCounts[s.name]} tools` : 'Tools'}
                    </button>
                  )}
                  <span className="flex items-center gap-0.5 opacity-100 md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100">
                  {confirming === s.id ? (
                    <>
                      <button
                        className="btn min-h-[28px] px-2 text-xs text-danger"
                        onClick={() => {
                          setConfirming(null);
                          onRemove(s.id);
                        }}
                      >
                        Remove {s.name}
                      </button>
                      <button className="btn btn-quiet min-h-[28px] px-2 text-xs" onClick={() => setConfirming(null)}>
                        Keep
                      </button>
                    </>
                  ) : (
                    <>
                      <button className="icon-btn h-7 w-7" onClick={() => onEdit(s)} aria-label={`Edit ${s.name}`}>
                        <EditPencil width={16} height={16} strokeWidth={1.8} aria-hidden />
                      </button>
                      <button className="icon-btn h-7 w-7" onClick={() => setConfirming(s.id)} aria-label={`Remove ${s.name}`}>
                        <Trash width={16} height={16} strokeWidth={1.8} aria-hidden />
                      </button>
                    </>
                  )}
                  </span>
                </span>
              </div>
            </li>
            </Fragment>
          );
        })}
      </ul>

      <div className="flex items-center justify-between gap-2 border-t border-line px-4 py-3">
        <ThemeSwitch />
        <span className="truncate text-xs text-muted" title={claudeVersion || undefined}>
          {claudeVersion ? `claude ${claudeVersion.split(' ')[0]}` : 'claude not found'}
        </span>
      </div>
    </aside>
  );
}
