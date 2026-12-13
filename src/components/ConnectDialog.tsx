import { useEffect, useMemo, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { CheckCircle, Copy, Key, OpenNewWindow, WarningTriangle, Xmark } from 'iconoir-react';
import * as api from '../api';
import { keyHeader, keyHint, type KeyFormat } from '../authHints';
import type { McpServer, RemoteConfig } from '../types';

interface Props {
  server: McpServer | null;
  onClose: () => void;
  onServers: (servers: McpServer[]) => void;
}

type OAuth =
  | { state: 'checking' }
  | { state: 'ready'; url: string }
  | { state: 'unavailable'; reason: string; ownApp: boolean; redirectUri: string };

const icon = { width: 16, height: 16, strokeWidth: 1.8, 'aria-hidden': true } as const;

/**
 * One place to connect any remote server: OAuth when it can register itself, your own OAuth
 * app when it cannot, or an API key sent in whichever header format the server expects.
 */
export function ConnectDialog({ server, onClose, onServers }: Props) {
  const url = (server?.config as RemoteConfig | undefined)?.url || '';
  const host = useMemo(() => {
    try {
      return new URL(url).hostname;
    } catch {
      return url;
    }
  }, [url]);
  const hint = useMemo(() => keyHint(url), [url]);

  const [oauth, setOauth] = useState<OAuth>({ state: 'checking' });
  const [changing, setChanging] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [format, setFormat] = useState<KeyFormat>(hint.format);
  const [rawHeader, setRawHeader] = useState(hint.header || 'X-API-Key');
  const [key, setKey] = useState('');
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [waiting, setWaiting] = useState(false);

  const connected = !!server?.signedIn && !changing;
  const name = server?.name || '';

  // Each time the dialog opens on a server, find out whether OAuth can work without help.
  useEffect(() => {
    if (!server) return;
    setChanging(false);
    setKey('');
    setClientId('');
    setClientSecret('');
    setError('');
    setWaiting(false);
    setFormat(hint.format);
    setRawHeader(hint.header || 'X-API-Key');
    setOauth({ state: 'checking' });
    let live = true;
    api
      .startSignIn(server.name)
      .then(({ url: signInUrl }) => live && setOauth({ state: 'ready', url: signInUrl }))
      .catch((e: api.SignInError) => {
        if (!live) return;
        setOauth({ state: 'unavailable', reason: e.message, ownApp: !!e.ownApp, redirectUri: e.redirectUri || '' });
        setShowKey(true);
      });
    return () => {
      live = false;
    };
    // Only when a different server opens; a refreshed copy of the same one should not restart sign-in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [server?.id, url]);

  useEffect(() => {
    if (server?.signedIn) setWaiting(false);
  }, [server?.signedIn]);

  const preview = keyHeader(format, key || '••••', rawHeader);

  const saveKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!key.trim()) return setError('Paste the key first.');
    setBusy(true);
    setError('');
    try {
      const { header, value } = keyHeader(format, key, rawHeader);
      const { servers } = await api.saveKey(name, header, value);
      onServers(servers);
      setKey('');
      setChanging(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const ownAppSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clientId.trim()) return setError('Paste the client ID first.');
    // Open the tab inside the click so the browser does not treat it as a pop-up.
    const tab = window.open('', '_blank');
    setError('');
    try {
      const { url: signInUrl } = await api.startSignIn(name, { clientId, clientSecret });
      if (tab) tab.location.href = signInUrl;
      else window.open(signInUrl, '_blank');
      setWaiting(true);
    } catch (err) {
      tab?.close();
      setError((err as Error).message);
    }
  };

  const disconnect = async () => {
    setBusy(true);
    try {
      const { servers } = await api.signOut(name);
      onServers(servers);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const copyRedirect = async (text: string) => {
    await navigator.clipboard.writeText(text).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const keyForm = (
    <form onSubmit={saveKey} className="space-y-3">
      <div>
        <label className="label" htmlFor="c-key">Key or token</label>
        <input
          id="c-key"
          type="password"
          className="field font-mono"
          value={key}
          onChange={(e) => {
            setKey(e.target.value);
            setError('');
          }}
          autoComplete="off"
          spellCheck={false}
        />
        {hint.where && <p className="hint">{hint.where}</p>}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="c-format">Send it as</label>
          <select id="c-format" className="field" value={format} onChange={(e) => setFormat(e.target.value as KeyFormat)}>
            <option value="bearer">Authorization: Bearer</option>
            <option value="token">Authorization: Token token=</option>
            <option value="raw">Its own header</option>
          </select>
        </div>
        {format === 'raw' && (
          <div>
            <label className="label" htmlFor="c-header">Header name</label>
            <input id="c-header" className="field font-mono" value={rawHeader} onChange={(e) => setRawHeader(e.target.value)} spellCheck={false} />
          </div>
        )}
      </div>
      <p className="hint font-mono">
        {preview.header}: {key ? preview.value.replace(key.trim(), '••••') : preview.value}
      </p>
      <div className="flex justify-end">
        <button type="submit" className="btn btn-primary" disabled={busy || !key.trim()}>
          Save key
        </button>
      </div>
    </form>
  );

  const ownAppForm = oauth.state === 'unavailable' && oauth.ownApp && (
    <details className="border-t border-line pt-4">
      <summary className="cursor-pointer text-sm font-semibold">Or sign in with your own OAuth app</summary>
      <p className="hint mt-2">Register an app with the provider, give it this redirect URL, then paste its client ID.</p>
      <form onSubmit={ownAppSignIn} className="mt-3 space-y-3">
                        <div>
                          <label className="label" htmlFor="c-redirect">Redirect URL to register</label>
                          <div className="flex gap-2">
                            <input id="c-redirect" className="field font-mono" value={oauth.redirectUri} readOnly onFocus={(e) => e.target.select()} />
                            <button type="button" className="btn shrink-0 gap-1" onClick={() => copyRedirect(oauth.redirectUri)}>
                              <Copy {...icon} />
                              {copied ? 'Copied' : 'Copy'}
                            </button>
                          </div>
                        </div>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div>
                            <label className="label" htmlFor="c-client">Client ID</label>
                            <input id="c-client" className="field font-mono" value={clientId} onChange={(e) => setClientId(e.target.value)} autoComplete="off" spellCheck={false} />
                          </div>
                          <div>
                            <label className="label" htmlFor="c-secret">Client secret, if it has one</label>
                            <input id="c-secret" type="password" className="field font-mono" value={clientSecret} onChange={(e) => setClientSecret(e.target.value)} autoComplete="off" spellCheck={false} />
                          </div>
                        </div>
                        <div className="flex items-center justify-end gap-3">
                          {waiting && <span className="text-sm text-muted">Finish in your browser, then come back here.</span>}
                          <button type="submit" className="btn btn-primary" disabled={!clientId.trim()}>
                            Sign in with this app
                          </button>
                        </div>
                      </form>
    </details>
  );

  return (
    <Dialog.Root open={!!server} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="dialog-panel" aria-describedby="c-desc">
          <div className="mb-1 flex items-center justify-between">
            <Dialog.Title className="text-lg font-semibold tracking-tight">Connect {name}</Dialog.Title>
            <Dialog.Close className="icon-btn" aria-label="Close">
              <Xmark width={20} height={20} strokeWidth={1.8} aria-hidden />
            </Dialog.Close>
          </div>
          <p id="c-desc" className="mb-4 truncate font-mono text-xs text-muted" title={url}>
            {url}
          </p>

          {connected ? (
            <div className="space-y-4">
              <p className="flex items-center gap-2 text-sm">
                <CheckCircle {...icon} className="text-accent" />
                {server?.authKind === 'key' ? `A key is saved and sent as the ${server.authHeader || 'Authorization'} header.` : 'Signed in with OAuth.'}
              </p>
              <p className="hint">Ostler keeps it on this computer and never shows it again. Claude only sees it inside the server config for a run.</p>
              <div className="flex justify-end gap-2">
                <button className="btn btn-quiet text-danger" onClick={disconnect} disabled={busy}>
                  {server?.authKind === 'key' ? 'Remove key' : 'Sign out'}
                </button>
                <button className="btn" onClick={() => setChanging(true)}>
                  Use something else
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              <section aria-label="Sign in">
                {oauth.state !== 'unavailable' && <h3 id="c-oauth" className="mb-2 text-sm font-semibold">Sign in</h3>}
                {oauth.state === 'checking' && <p className="text-sm text-muted">Checking how {host} signs in…</p>}
                {oauth.state === 'ready' && (
                  <div className="flex flex-wrap items-center gap-3">
                    <a className="btn btn-primary gap-2" href={oauth.url} target="_blank" rel="noopener" onClick={() => setWaiting(true)}>
                      <Key {...icon} />
                      Sign in to {host}
                      <OpenNewWindow {...icon} width={14} height={14} />
                    </a>
                    <span className="text-sm text-muted">
                      {waiting ? 'Finish in your browser, then come back here.' : 'Opens the server’s own sign-in page in your browser.'}
                    </span>
                  </div>
                )}
                {oauth.state === 'unavailable' && (
                  <>
                    <p className="flex items-start gap-2 text-sm">
                      <WarningTriangle {...icon} className="mt-0.5 shrink-0 text-warn" />
                      <span>
                        {oauth.reason}{' '}
                        Use an API key instead.
                      </span>
                    </p>
                  </>
                )}
              </section>

              <section aria-labelledby="c-key-h" className={oauth.state === 'unavailable' ? '' : 'border-t border-line pt-4'}>
                {showKey || oauth.state === 'unavailable' ? (
                  <>
                    <h3 id="c-key-h" className="mb-2 text-sm font-semibold">API key</h3>
                    {keyForm}
                  </>
                ) : (
                  <button id="c-key-h" className="btn btn-quiet px-0 text-sm" onClick={() => setShowKey(true)}>
                    Use an API key instead
                  </button>
                )}
              </section>

              {ownAppForm}

              {error && (
                <p role="alert" className="text-sm text-danger">
                  {error}
                </p>
              )}
              {changing && (
                <div className="flex justify-end">
                  <button className="btn btn-quiet" onClick={() => setChanging(false)}>
                    Keep the current one
                  </button>
                </div>
              )}
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
