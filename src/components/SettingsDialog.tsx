import { useEffect, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import * as Switch from '@radix-ui/react-switch';
import { Download, Upload, Xmark } from 'iconoir-react';
import type { McpServer, PermissionMode, Settings } from '../types';
import { applyBundle, describeBundle, makeBundle, readBundle, type Bundle } from '../bundle';

interface Props {
  open: boolean;
  settings: Settings;
  onClose: () => void;
  onSave: (settings: Settings) => void;
  servers: McpServer[];
  home: string;
  /** Applies an imported setup. Settings are null when the file had none. */
  onImport: (servers: McpServer[], settings: Settings | null) => void;
}

export function SettingsDialog({ open, settings, onClose, onSave, servers, home, onImport }: Props) {
  const [draft, setDraft] = useState(settings);
  const [pending, setPending] = useState<{ file: string; bundle: Bundle } | null>(null);
  const [problem, setProblem] = useState('');
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) setDraft(settings);
    else {
      setPending(null);
      setProblem('');
    }
  }, [open, settings]);

  const exportSetup = () => {
    const url = URL.createObjectURL(new Blob([makeBundle(servers, settings, home)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `pane-setup-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const pick = async (file: File | undefined) => {
    setProblem('');
    setPending(null);
    if (!file) return;
    try {
      const bundle = readBundle(await file.text());
      if (!bundle.servers.length && !bundle.settings) throw new Error('That file has no servers or settings in it.');
      setPending({ file: file.name, bundle });
    } catch (e) {
      setProblem((e as Error).message);
    }
  };

  const apply = (mode: 'add' | 'replace') => {
    if (!pending) return;
    onImport(applyBundle(servers, pending.bundle, mode), pending.bundle.settings);
    onClose();
  };

  return (
    <Dialog.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="dialog-panel" aria-describedby={undefined}>
          <div className="mb-4 flex items-center justify-between">
            <Dialog.Title className="text-lg font-semibold tracking-tight">Run settings</Dialog.Title>
            <Dialog.Close className="icon-btn" aria-label="Close">
              <Xmark width={20} height={20} strokeWidth={1.8} aria-hidden />
            </Dialog.Close>
          </div>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              onSave(draft);
              onClose();
            }}
          >
            <div>
              <label className="label" htmlFor="s-model">Model</label>
              <input id="s-model" className="field" list="s-models" value={draft.model} onChange={(e) => setDraft({ ...draft, model: e.target.value })} placeholder="Your Claude Code default" spellCheck={false} />
              <datalist id="s-models">
                <option value="sonnet" />
                <option value="opus" />
                <option value="haiku" />
                <option value="fable" />
              </datalist>
              <p className="hint">An alias or a full model ID. Leave empty to use whatever claude uses in your terminal.</p>
            </div>
            <div>
              <label className="label" htmlFor="s-cwd">Working folder</label>
              <input id="s-cwd" className="field font-mono" value={draft.cwd} onChange={(e) => setDraft({ ...draft, cwd: e.target.value })} spellCheck={false} />
              <p className="hint">Where claude runs. Local servers start from here too.</p>
            </div>
            <div>
              <label className="label" htmlFor="s-perm">Permissions</label>
              <select id="s-perm" className="field" value={draft.permissionMode} onChange={(e) => setDraft({ ...draft, permissionMode: e.target.value as PermissionMode })}>
                <option value="default">Allow tools from switched-on servers only</option>
                <option value="acceptEdits">Also allow file edits</option>
                <option value="bypassPermissions">Allow everything without asking</option>
              </select>
              <p className="hint">Nobody can answer a permission prompt in a -p run, so anything not allowed here is denied.</p>
            </div>
            <div className="flex items-center justify-between gap-4">
              <label htmlFor="s-builtins" className="min-w-0">
                <span className="label mb-0">Built-in tools</span>
                <span className="hint mt-0 block">Read, Bash, WebFetch and the rest. Switch off to see what the model does with your servers alone.</span>
              </label>
              <Switch.Root id="s-builtins" className="switch" checked={draft.builtins} onCheckedChange={(v) => setDraft({ ...draft, builtins: v })}>
                <Switch.Thumb className="switch-thumb" />
              </Switch.Root>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" className="btn btn-quiet" onClick={onClose}>Cancel</button>
              <button type="submit" className="btn btn-primary">Save settings</button>
            </div>
          </form>

          <div className="mt-5 border-t border-line pt-4">
            <h3 className="text-sm font-medium">Whole setup</h3>
            <p className="hint">Every server, its set and switch, and the run settings above, as one file.</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className="btn" onClick={exportSetup}>
                <Download width={16} height={16} strokeWidth={1.8} aria-hidden />
                Export to a file
              </button>
              <button type="button" className="btn" onClick={() => picker.current?.click()}>
                <Upload width={16} height={16} strokeWidth={1.8} aria-hidden />
                Import from a file
              </button>
              <input
                ref={picker}
                type="file"
                accept=".json,application/json"
                className="sr-only"
                tabIndex={-1}
                aria-label="Setup file to import"
                onChange={(e) => {
                  pick(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
            </div>
            <p className="hint">
              The file holds any tokens you typed into headers or env vars, so treat it like a password. Sign-ins are left out and
              are asked for again.
            </p>
            {problem && <p role="alert" className="mt-2 text-sm text-danger">{problem}</p>}
            {pending && (
              <div className="mt-3 rounded-control border border-line bg-sunken p-3" role="group" aria-label="Import this setup">
                <p className="text-sm">
                  <span className="font-medium">{pending.file}</span> has {describeBundle(pending.bundle)}.
                  {pending.bundle.skipped > 0 && ` ${pending.bundle.skipped} unusable ${pending.bundle.skipped === 1 ? 'entry was' : 'entries were'} left out.`}
                </p>
                <p className="hint">
                  Adding keeps your {servers.length} {servers.length === 1 ? 'server' : 'servers'} and updates any with the same name.
                  Replacing removes yours first.{pending.bundle.settings ? ' Either way the run settings come from the file.' : ''}
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" className="btn btn-primary" onClick={() => apply('add')}>Add to mine</button>
                  <button type="button" className="btn" onClick={() => apply('replace')}>Replace mine</button>
                  <button type="button" className="btn btn-quiet" onClick={() => setPending(null)}>Cancel</button>
                </div>
              </div>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
