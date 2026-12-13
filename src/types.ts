import type { Trace } from './trace';

export interface StdioConfig {
  command: string;
  args?: string[];
  env?: Record<string, string>;
}

export interface RemoteConfig {
  type?: 'http' | 'sse';
  url: string;
  headers?: Record<string, string>;
}

export type McpConfig = StdioConfig | RemoteConfig;

export interface McpServer {
  id: string;
  name: string;
  enabled: boolean;
  config: McpConfig;
  /** Optional set this server belongs to, e.g. "PagerDuty". One switch flips the whole set. */
  group?: string;
  /** Set by the backend when it holds an OAuth token for this server. The token itself never reaches the browser. */
  signedIn?: boolean;
  /** How it is signed in: an OAuth token, or an API key saved as a header (named in authHeader). */
  authKind?: 'oauth' | 'key';
  authHeader?: string;
}

/** Servers in the order the rail shows them: sets first, in first-seen order, then the rest. */
export function ordered(servers: McpServer[]): McpServer[] {
  const groups: string[] = [];
  for (const s of servers) if (s.group && !groups.includes(s.group)) groups.push(s.group);
  return [...groups.flatMap((g) => servers.filter((s) => s.group === g)), ...servers.filter((s) => !s.group)];
}

export type PermissionMode = 'default' | 'acceptEdits' | 'bypassPermissions';

export interface Settings {
  model: string;
  cwd: string;
  permissionMode: PermissionMode;
  builtins: boolean;
}

/** Where traces go. Header values never reach the browser: stored ones read "Name: (saved)". */
export interface OtlpSettings {
  endpoint: string;
  headers: string;
  auto: boolean;
}

export interface AppState {
  servers: McpServer[];
  settings: Settings;
  otlp: OtlpSettings;
  claude: { bin: string; version: string | null };
  home: string;
  /** The backend's CPU architecture, e.g. arm64 or x64, to pick the right download. */
  arch?: string;
}

export interface FoundServer {
  name: string;
  config: McpConfig;
  source: string;
}

export type Item =
  | { kind: 'user'; text: string; servers: string[]; added?: boolean }
  | { kind: 'assistant'; text: string }
  | { kind: 'tool'; id: string; name: string; input: unknown; result?: string; isError?: boolean }
  | { kind: 'meta'; note?: string; costUsd?: number; ms?: number; turns?: number }
  | { kind: 'error'; text: string }
  | { kind: 'trace'; trace: Trace; open?: boolean };

export interface Session {
  id: string;
  claudeId?: string;
  title: string;
  items: Item[];
  updated: number;
}

export function isRemote(config: McpConfig): config is RemoteConfig {
  return typeof (config as RemoteConfig).url === 'string' && !!(config as RemoteConfig).url;
}

/** One line that tells you which server this is without opening it. */
export function describe(config: McpConfig): string {
  if (isRemote(config)) {
    try {
      const u = new URL(config.url);
      return u.host + (u.pathname === '/' ? '' : u.pathname);
    } catch {
      return config.url;
    }
  }
  return [config.command, ...(config.args || [])].join(' ');
}
