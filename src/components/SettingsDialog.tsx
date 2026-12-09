import { useEffect, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import * as Switch from '@radix-ui/react-switch';
import { Xmark } from 'iconoir-react';
import type { PermissionMode, Settings } from '../types';

interface Props {
  open: boolean;
  settings: Settings;
  onClose: () => void;
  onSave: (settings: Settings) => void;
}

export function SettingsDialog({ open, settings, onClose, onSave }: Props) {
  const [draft, setDraft] = useState(settings);
  useEffect(() => {
    if (open) setDraft(settings);
  }, [open, settings]);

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
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
