import type { AppState, FoundServer, McpServer, OtlpSettings, Settings } from './types';

async function json<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as { error?: string }).error || `Request failed (${res.status})`);
  return body as T;
}

const put = (url: string, body: unknown) =>
  fetch(url, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

export const getState = () => fetch('/api/state').then((r) => json<AppState>(r));

export const saveServers = (servers: McpServer[]) =>
  put('/api/servers', { servers }).then((r) => json<{ servers: McpServer[] }>(r));

export const saveSettings = (settings: Settings) =>
  put('/api/settings', { settings }).then((r) => json<{ settings: Settings }>(r));

export const saveOtlp = (otlp: OtlpSettings) => put('/api/otlp', { otlp }).then((r) => json<{ otlp: OtlpSettings }>(r));

/** Sends an OTLP/JSON request to the collector. With config, uses that draft instead of the saved one. */
export const sendTraces = (payload: unknown, config?: OtlpSettings) =>
  fetch('/api/otlp/send', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ payload, config }) }).then((r) =>
    json<{ spans: number }>(r),
  );

export const discover = () => fetch('/api/discover').then((r) => json<{ found: FoundServer[] }>(r));

export interface ToolInfo {
  name: string;
  description?: string;
  inputSchema?: { properties?: Record<string, { type?: string | string[]; description?: string; enum?: unknown[] }>; required?: string[] };
}

export interface Inspection {
  tools: ToolInfo[];
  prompts: { name: string; description: string; arguments: { name: string; required?: boolean }[] }[];
  resources: { name: string; uri: string; description: string }[];
  instructions: string;
}

const post = (url: string, body: unknown) =>
  fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

/** Connects to one server and reports what it offers. Throws with needsAuth set when it wants a sign-in. */
export async function inspect(name: string): Promise<Inspection> {
  const res = await post('/api/inspect', { name });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error || 'The server did not answer.'), { needsAuth: !!body.needsAuth });
  return body as Inspection;
}

export type SignInError = Error & { ownApp?: boolean; redirectUri?: string };

/** Starts an OAuth sign-in. Pass your own client ID for servers that do not let Ostler register itself. */
export async function startSignIn(name: string, own?: { clientId: string; clientSecret?: string }): Promise<{ url: string }> {
  const res = await post('/api/oauth/start', { name, ...own });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw Object.assign(new Error(body.error || 'Could not start the sign-in.'), { ownApp: !!body.ownApp, redirectUri: body.redirectUri || '' }) as SignInError;
  }
  return body;
}

/** Saves an API key as one header on a remote server. The key stays in the backend. */
export const saveKey = (name: string, header: string, value: string) =>
  post('/api/auth/key', { name, header, value }).then((r) => json<{ servers: McpServer[] }>(r));

/** Keys and sign-ins sealed with a passphrase. The browser only ever holds the sealed blob. */
export type Vault = Record<string, unknown>;
export interface VaultCount {
  servers: number;
  signIns: number;
  collector: boolean;
}

export const exportVault = (passphrase: string) =>
  post('/api/vault/export', { passphrase }).then((r) => json<{ vault: Vault; count: VaultCount }>(r));

/** Checks the passphrase without changing anything. */
export const checkVault = (vault: Vault, passphrase: string) =>
  post('/api/vault/import', { vault, passphrase, check: true }).then((r) => json<{ count: VaultCount }>(r));

/** Opens the blob and puts its keys on the servers with the same names. */
export const importVault = (vault: Vault, passphrase: string) =>
  post('/api/vault/import', { vault, passphrase }).then((r) => json<{ applied: number; servers: McpServer[]; otlp: OtlpSettings }>(r));

export const signOut = (name: string) => post('/api/oauth/signout', { name }).then((r) => json<{ servers: McpServer[] }>(r));

export interface ChatRequest {
  prompt: string;
  sessionId?: string;
  enabled: string[];
  /** Overrides for this run only (Compare uses it to give each side its model). */
  settings?: { model?: string };
}

/** Adds a message to a run that is still working. Throws if it has already finished. */
export const addToRun = (runId: string, text: string) => post('/api/chat/add', { runId, text }).then((r) => json<{ ok: true }>(r));

/** Runs one turn and hands each stream-json event to onEvent as it arrives. */
export async function chat(
  body: ChatRequest,
  onEvent: (event: Record<string, any>) => void,
  signal: AbortSignal,
): Promise<void> {
  const res = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok || !res.body) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `Could not start the run (${res.status})`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nl: number;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line) continue;
      try {
        onEvent(JSON.parse(line));
      } catch {
        /* a non-JSON line from the CLI: nothing to render */
      }
    }
  }
}
