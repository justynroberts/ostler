import { useEffect, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import * as Switch from '@radix-ui/react-switch';
import { Download, Upload, Xmark } from 'iconoir-react';
import type { McpServer, OtlpSettings, PermissionMode, Settings } from '../types';
import * as api from '../api';
import { applyBundle, describeBundle, makeBundle, readBundle, type Bundle } from '../bundle';

interface Props {
  open: boolean;
  settings: Settings;
  onClose: () => void;
  onSave: (settings: Settings) => void;
  otlp: OtlpSettings;
  /** Rejects with the backend's reason when the collector settings are not usable. */
  onSaveOtlp: (otlp: OtlpSettings) => Promise<void>;
  servers: McpServer[];
  home: string;
  /** Applies an imported setup. Settings are null when the file had none; keys come with their passphrase. */
  onImport: (servers: McpServer[], settings: Settings | null, keys: { vault: api.Vault; passphrase: string } | null) => Promise<void>;
}

export function SettingsDialog({ open, settings, onClose, onSave, otlp, onSaveOtlp, servers, home, onImport }: Props) {
  const [otlpDraft, setOtlpDraft] = useState(otlp);
  const [otlpNote, setOtlpNote] = useState<{ text: string; error: boolean } | null>(null);
  const [testing, setTesting] = useState(false);
  const [draft, setDraft] = useState(settings);
  const [pending, setPending] = useState<{ file: string; bundle: Bundle } | null>(null);
  const [problem, setProblem] = useState('');
  const [withKeys, setWithKeys] = useState(false);
  const [phrase, setPhrase] = useState('');
  const [phrase2, setPhrase2] = useState('');
  const [exportNote, setExportNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [openPhrase, setOpenPhrase] = useState('');
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) {
      setDraft(settings);
      setOtlpDraft(otlp);
      setOtlpNote(null);
    } else {
      setPending(null);
      setProblem('');
      setPhrase('');
      setPhrase2('');
      setOpenPhrase('');
      setExportNote('');
    }
  }, [open, settings, otlp]);

  const phraseProblem = !withKeys
    ? ''
    : phrase.length < 8
      ? 'Use a passphrase of at least 8 characters.'
      : phrase !== phrase2
        ? 'The two passphrases do not match.'
        : '';

  const exportSetup = async () => {
    setProblem('');
    setExportNote('');
    let vault: api.Vault | null = null;
    if (withKeys) {
      if (phraseProblem) return setProblem(phraseProblem);
      setBusy(true);
      try {
        const sealed = await api.exportVault(phrase);
        vault = sealed.vault;
        const { servers: n, signIns, collector } = sealed.count;
        setExportNote(
          `Locked keys for ${n} ${n === 1 ? 'server' : 'servers'}${signIns ? ` (${signIns} ${signIns === 1 ? 'sign-in' : 'sign-ins'})` : ''}${collector ? ' and the collector' : ''}. Keep the passphrase somewhere safe: without it they cannot be opened.`,
        );
      } catch (e) {
        setProblem((e as Error).message);
        return;
      } finally {
        setBusy(false);
      }
    }
    const url = URL.createObjectURL(new Blob([makeBundle(servers, settings, home, vault)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `ostler-setup-${new Date().toISOString().slice(0, 10)}.json`;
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

  const apply = async (mode: 'add' | 'replace') => {
    if (!pending) return;
    setProblem('');
    const vault = pending.bundle.vault;
    let keys: { vault: api.Vault; passphrase: string } | null = null;
    if (vault && openPhrase) {
      setBusy(true);
      try {
        // A wrong passphrase is caught here, before anything in the file is saved.
        await api.checkVault(vault, openPhrase);
        keys = { vault, passphrase: openPhrase };
      } catch (e) {
        setBusy(false);
        setProblem((e as Error).message);
        return;
      }
    }
    try {
      await onImport(applyBundle(servers, pending.bundle, mode), pending.bundle.settings, keys);
      onClose();
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setBusy(false);
    }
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
            onSubmit={async (e) => {
              e.preventDefault();
              const changed =
                otlpDraft.endpoint !== otlp.endpoint || otlpDraft.headers !== otlp.headers || otlpDraft.auto !== otlp.auto;
              if (changed) {
                try {
                  await onSaveOtlp(otlpDraft);
                } catch (err) {
                  setOtlpNote({ text: (err as Error).message, error: true });
                  return;
                }
              }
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
            <fieldset className="space-y-3 border-t border-line pt-4">
              <legend className="sr-only">Traces</legend>
              <div>
                <label className="label" htmlFor="s-otlp">Trace collector</label>
                <input
                  id="s-otlp"
                  className="field font-mono"
                  value={otlpDraft.endpoint}
                  onChange={(e) => setOtlpDraft({ ...otlpDraft, endpoint: e.target.value })}
                  placeholder="http://localhost:4318"
                  spellCheck={false}
                  inputMode="url"
                />
                <p className="hint">Any OTLP/HTTP endpoint. A bare address gets /v1/traces added. Leave empty to only download traces.</p>
              </div>
              <div>
                <label className="label" htmlFor="s-otlp-h">Headers</label>
                <textarea
                  id="s-otlp-h"
                  className="field min-h-[64px] font-mono"
                  rows={2}
                  value={otlpDraft.headers}
                  onChange={(e) => setOtlpDraft({ ...otlpDraft, headers: e.target.value })}
                  placeholder={'Authorization: Bearer …\nDash0-Dataset: default'}
                  spellCheck={false}
                />
                <p className="hint">
                  One per line. Saved values show as (saved) and stay on this computer; leave them as they are to keep them. The setup
                  export carries them only when keys are included.
                </p>
              </div>
              <div className="flex items-center justify-between gap-4">
                <label htmlFor="s-otlp-auto" className="min-w-0">
                  <span className="label mb-0">Send every run</span>
                  <span className="hint mt-0 block">Each run's trace goes to the collector when it ends.</span>
                </label>
                <Switch.Root
                  id="s-otlp-auto"
                  className="switch"
                  checked={otlpDraft.auto}
                  disabled={!otlpDraft.endpoint.trim()}
                  onCheckedChange={(v) => setOtlpDraft({ ...otlpDraft, auto: v })}
                >
                  <Switch.Thumb className="switch-thumb" />
                </Switch.Root>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className="btn"
                  disabled={!otlpDraft.endpoint.trim() || testing}
                  onClick={async () => {
                    setTesting(true);
                    setOtlpNote(null);
                    try {
                      await api.sendTraces({ resourceSpans: [] }, otlpDraft);
                      setOtlpNote({ text: 'The collector accepted an empty request.', error: false });
                    } catch (err) {
                      setOtlpNote({ text: (err as Error).message, error: true });
                    } finally {
                      setTesting(false);
                    }
                  }}
                >
                  {testing ? 'Testing' : 'Test the collector'}
                </button>
                {otlpNote && (
                  <span role="status" className={`text-xs ${otlpNote.error ? 'text-danger' : 'text-muted'}`}>
                    {otlpNote.text}
                  </span>
                )}
              </div>
            </fieldset>
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" className="btn btn-quiet" onClick={onClose}>Cancel</button>
              <button type="submit" className="btn btn-primary">Save settings</button>
            </div>
          </form>

          <div className="mt-5 border-t border-line pt-4">
            <h3 className="text-sm font-medium">Whole setup</h3>
            <p className="hint">Every server, its set and switch, and the run settings above, as one file.</p>
            <div className="mt-3 flex items-center justify-between gap-4">
              <label htmlFor="s-keys" className="min-w-0">
                <span className="label mb-0">Include keys and sign-ins</span>
                <span className="hint mt-0 block">Locked with a passphrase you choose. Ostler cannot recover it.</span>
              </label>
              <Switch.Root id="s-keys" className="switch" checked={withKeys} onCheckedChange={setWithKeys}>
                <Switch.Thumb className="switch-thumb" />
              </Switch.Root>
            </div>
            {withKeys && (
              <div className="mt-3 grid grid-cols-2 gap-3">
                <div>
                  <label className="label" htmlFor="s-phrase">Passphrase</label>
                  <input id="s-phrase" type="password" className="field" value={phrase} onChange={(e) => setPhrase(e.target.value)} autoComplete="new-password" />
                </div>
                <div>
                  <label className="label" htmlFor="s-phrase2">Again</label>
                  <input id="s-phrase2" type="password" className="field" value={phrase2} onChange={(e) => setPhrase2(e.target.value)} autoComplete="new-password" />
                </div>
              </div>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className="btn" onClick={exportSetup} disabled={busy || (withKeys && !!phraseProblem)}>
                <Download width={16} height={16} strokeWidth={1.8} aria-hidden />
                {withKeys ? 'Export with keys' : 'Export to a file'}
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
            {withKeys && phraseProblem && (phrase || phrase2) && <p className="hint">{phraseProblem}</p>}
            {!withKeys && (
              <p className="hint">
                Without keys, secret env vars and headers are written as (saved) and sign-ins are left out; they are asked for again after
                an import elsewhere. Everything else comes across as it is.
              </p>
            )}
            {exportNote && <p role="status" className="hint">{exportNote}</p>}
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
                {pending.bundle.vault && (
                  <div className="mt-3">
                    <label className="label" htmlFor="s-open-phrase">Passphrase for the keys</label>
                    <input
                      id="s-open-phrase"
                      type="password"
                      className="field"
                      value={openPhrase}
                      onChange={(e) => setOpenPhrase(e.target.value)}
                      autoComplete="off"
                    />
                    <p className="hint">Keys go only to servers with the same name and address. Leave it empty to import without them.</p>
                  </div>
                )}
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" className="btn btn-primary" disabled={busy} onClick={() => apply('add')}>{busy ? 'Importing' : 'Add to mine'}</button>
                  <button type="button" className="btn" disabled={busy} onClick={() => apply('replace')}>Replace mine</button>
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
