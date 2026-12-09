import type { AppState, FoundServer, McpServer, Settings } from './types';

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

export const discover = () => fetch('/api/discover').then((r) => json<{ found: FoundServer[] }>(r));

export interface ChatRequest {
  prompt: string;
  sessionId?: string;
  enabled: string[];
}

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
