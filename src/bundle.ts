// A whole Ostler setup as one file: every server, its set and switch, and the run
// settings. Keys and sign-ins are only in it when asked for, and then only as a blob the
// backend sealed with a passphrase (server/vault.mjs): the browser never holds them in the clear.
import type { McpConfig, McpServer, PermissionMode, Settings } from './types';

export interface BundleServer {
  name: string;
  enabled: boolean;
  group?: string;
  config: McpConfig;
}

export interface Bundle {
  servers: BundleServer[];
  /** Missing when the file was a plain .mcp.json, which has no run settings. */
  settings: Settings | null;
  /** Entries in the file that could not be used. */
  skipped: number;
  /** Sealed keys and sign-ins, when the export included them. */
  vault: Record<string, unknown> | null;
}

const NAME_RE = /^[A-Za-z0-9_-]{1,64}$/;
const MODES: PermissionMode[] = ['default', 'acceptEdits', 'bypassPermissions'];

/** The file to save. The home folder becomes ~ so the working folder survives a move to another Mac. */
export function makeBundle(servers: McpServer[], settings: Settings, home: string, vault?: Record<string, unknown> | null): string {
  const cwd = home && (settings.cwd === home || settings.cwd.startsWith(`${home}/`)) ? `~${settings.cwd.slice(home.length)}` : settings.cwd;
  return JSON.stringify(
    {
      ostler: 1,
      exported: new Date().toISOString(),
      settings: { ...settings, cwd },
      servers: servers.map((s) => ({ name: s.name, enabled: s.enabled, ...(s.group ? { group: s.group } : {}), config: s.config })),
      ...(vault ? { secrets: vault } : {}),
    },
    null,
    2,
  );
}

function usableConfig(config: unknown): config is McpConfig {
  if (!config || typeof config !== 'object') return false;
  const c = config as { url?: unknown; command?: unknown };
  return (typeof c.url === 'string' && !!c.url) || (typeof c.command === 'string' && !!c.command);
}

/** Reads a Ostler export, or a .mcp.json / Claude Desktop config as servers only. Throws if it is neither. */
export function readBundle(text: string): Bundle {
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('That file is not JSON.');
  }
  if (!json || typeof json !== 'object') throw new Error('That file does not hold a Ostler setup.');

  let entries: BundleServer[];
  let settings: Settings | null = null;
  const vault = json.secrets && typeof json.secrets === 'object' && json.secrets.v === 1 ? (json.secrets as Record<string, unknown>) : null;
  if (Array.isArray(json.servers)) {
    entries = json.servers.map((s: any) => ({
      name: s?.name,
      enabled: !!s?.enabled,
      ...(typeof s?.group === 'string' && s.group.trim() ? { group: s.group.trim().slice(0, 40) } : {}),
      config: s?.config,
    }));
    const raw = json.settings;
    if (raw && typeof raw === 'object') {
      settings = {
        model: typeof raw.model === 'string' ? raw.model.trim() : '',
        cwd: typeof raw.cwd === 'string' && raw.cwd.trim() ? raw.cwd.trim() : '~',
        permissionMode: MODES.includes(raw.permissionMode) ? raw.permissionMode : 'default',
        builtins: raw.builtins !== false,
      };
    }
  } else if (json.mcpServers && typeof json.mcpServers === 'object') {
    entries = Object.entries(json.mcpServers).map(([name, config]) => ({ name, enabled: false, config: config as McpConfig }));
  } else {
    throw new Error('That file does not hold a Ostler setup or an MCP server list.');
  }

  const seen = new Set<string>();
  const servers = entries.filter((s) => {
    if (typeof s.name !== 'string' || !NAME_RE.test(s.name) || seen.has(s.name) || !usableConfig(s.config)) return false;
    seen.add(s.name);
    return true;
  });
  return { servers, settings, skipped: entries.length - servers.length, vault };
}

/**
 * The server list after an import. A server that keeps its name keeps its id,
 * so a sign-in to the same URL survives. Adding leaves what is already here
 * switched as it was; replacing takes everything from the file.
 */
export function applyBundle(current: McpServer[], bundle: Bundle, mode: 'add' | 'replace'): McpServer[] {
  const byName = new Map(current.map((s) => [s.name, s]));
  const incoming = bundle.servers.map((s): McpServer => {
    const old = byName.get(s.name);
    return {
      id: old?.id ?? crypto.randomUUID(),
      name: s.name,
      enabled: mode === 'add' && old ? old.enabled : s.enabled,
      config: s.config,
      ...(s.group ? { group: s.group } : {}),
    };
  });
  if (mode === 'replace') return incoming;
  const names = new Set(incoming.map((s) => s.name));
  return [...current.filter((s) => !names.has(s.name)), ...incoming];
}

/** A short count for the confirmation step, e.g. "7 servers in 2 sets, and run settings". */
export function describeBundle(bundle: Bundle): string {
  const n = bundle.servers.length;
  const sets = new Set(bundle.servers.map((s) => s.group).filter(Boolean)).size;
  const parts = [`${n} ${n === 1 ? 'server' : 'servers'}${sets ? ` in ${sets} ${sets === 1 ? 'set' : 'sets'}` : ''}`];
  if (bundle.settings) parts.push('run settings');
  if (bundle.vault) parts.push('keys locked with a passphrase');
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0];
}
