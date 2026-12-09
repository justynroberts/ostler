// Pure helpers that turn the UI's state into a `claude -p` invocation.

const NAME_RE = /^[A-Za-z0-9_-]{1,64}$/;

export function isValidName(name) {
  return typeof name === 'string' && NAME_RE.test(name);
}

/** Build the JSON that goes to --mcp-config from the servers switched on for this turn. */
export function buildMcpConfig(servers) {
  const mcpServers = {};
  for (const s of servers) {
    if (!isValidName(s.name)) throw new Error(`Invalid server name: ${s.name}`);
    const c = s.config || {};
    if (typeof c.url === 'string' && c.url) {
      mcpServers[s.name] = {
        type: c.type === 'sse' ? 'sse' : 'http',
        url: c.url,
        ...(c.headers && Object.keys(c.headers).length ? { headers: c.headers } : {}),
      };
    } else if (typeof c.command === 'string' && c.command) {
      mcpServers[s.name] = {
        command: c.command,
        args: Array.isArray(c.args) ? c.args.map(String) : [],
        ...(c.env && Object.keys(c.env).length ? { env: c.env } : {}),
      };
    } else {
      throw new Error(`Server "${s.name}" has neither a command nor a URL`);
    }
  }
  return { mcpServers };
}

const PERMISSION_MODES = new Set(['default', 'acceptEdits', 'bypassPermissions']);

/**
 * Arguments for one run. Messages go in on stdin as stream-json, so more can be
 * added while it runs and the variadic --allowedTools flag can safely sit last.
 * --replay-user-messages makes claude echo each message when it takes it in,
 * which is how the backend knows nothing is still waiting to be read.
 */
export function buildArgs({ configPath, servers, sessionId, model, permissionMode, builtins }) {
  const args = [
    '-p',
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--replay-user-messages',
    '--verbose',
    '--include-partial-messages',
    '--strict-mcp-config',
    '--mcp-config', configPath,
  ];
  if (sessionId) args.push('--resume', sessionId);
  if (model) args.push('--model', model);
  if (permissionMode && permissionMode !== 'default' && PERMISSION_MODES.has(permissionMode)) {
    args.push('--permission-mode', permissionMode);
  }
  if (!builtins) args.push('--tools', '');
  if (servers.length) args.push('--allowedTools', ...servers.map((s) => `mcp__${s.name}`));
  return args;
}

/** One line of stream-json input: a user message. */
export function userMessage(text) {
  return JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: String(text) }] } }) + '\n';
}

/**
 * Keeps count of messages written to a run that claude has not yet taken in.
 * A run is over when a result arrives with nothing waiting; a message that
 * arrived too late for the turn in progress starts another turn instead.
 */
export function runTracker() {
  let waiting = 0;
  return {
    sent() {
      waiting++;
    },
    /** Feed every stdout event. Returns true when stdin should now be closed. */
    saw(event) {
      if (event?.type === 'user' && event.isReplay) waiting = Math.max(0, waiting - 1);
      return event?.type === 'result' && waiting === 0;
    },
    get waiting() {
      return waiting;
    },
  };
}

const cleanName = (s) => s.replace(/[^A-Za-z0-9_-]/g, '_').replace(/^_+|_+$/g, '').slice(0, 48) || 'server';

/** Turn an MCP Registry /v0/servers response into entries the UI can add in one click. */
export function mapRegistry(data) {
  const out = [];
  const seen = new Set();
  for (const item of data?.servers || []) {
    const s = item?.server || item;
    if (!s?.name) continue;
    const meta = item?._meta?.['io.modelcontextprotocol.registry/official'];
    if (meta && (meta.isLatest === false || (meta.status && meta.status !== 'active'))) continue;

    const short = cleanName(String(s.name).split('/').pop() || s.name);
    const base = {
      title: s.title || s.name,
      description: s.description || '',
      website: s.websiteUrl || s.repository?.url || '',
      registryName: s.name,
    };
    const push = (entry) => {
      const key = `${s.name}|${entry.kind}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ ...base, ...entry });
    };

    const pkg = (s.packages || []).find(
      (p) => ['npm', 'pypi', 'oci'].includes(p?.registryType) && (!p.transport || p.transport.type === 'stdio'),
    );
    if (pkg?.identifier) {
      const env = {};
      const needs = [];
      for (const v of pkg.environmentVariables || []) {
        if (!v?.name) continue;
        env[v.name] = String(v.default ?? v.value ?? '');
        if (v.isRequired !== false && !env[v.name]) needs.push(v.name);
      }
      let command;
      let args;
      if (pkg.registryType === 'npm') {
        command = pkg.runtimeHint || 'npx';
        args = ['-y', pkg.version ? `${pkg.identifier}@${pkg.version}` : pkg.identifier];
      } else if (pkg.registryType === 'pypi') {
        command = pkg.runtimeHint || 'uvx';
        args = [pkg.identifier];
      } else {
        command = 'docker';
        args = ['run', '-i', '--rm', ...Object.keys(env).flatMap((k) => ['-e', k]), pkg.identifier];
      }
      for (const a of pkg.packageArguments || []) {
        if (a?.type === 'named' && a.name) {
          args.push(a.name);
          if (a.value) args.push(String(a.value));
        } else if (a?.value) args.push(String(a.value));
        else if (a?.valueHint) {
          args.push(`<${a.valueHint}>`);
          needs.push(a.valueHint);
        }
      }
      push({ name: short, kind: 'local', config: { command, args, env }, needs });
    }

    const remote = (s.remotes || []).find((r) => r?.url);
    if (remote) {
      const headers = {};
      const needs = [];
      for (const h of remote.headers || []) {
        if (!h?.name) continue;
        headers[h.name] = String(h.value ?? '');
        if (h.isRequired !== false && !headers[h.name]) needs.push(h.name);
      }
      push({
        name: pkg?.identifier ? `${short}-remote` : short,
        kind: 'remote',
        config: { type: remote.type === 'sse' ? 'sse' : 'http', url: remote.url, headers },
        needs,
      });
    }
  }
  return out;
}

/** Pull server definitions out of any of the JSON shapes people paste or keep on disk. */
export function extractServers(json, source) {
  const found = [];
  const take = (map, src) => {
    if (!map || typeof map !== 'object') return;
    for (const [name, config] of Object.entries(map)) {
      if (config && typeof config === 'object' && (config.command || config.url)) {
        found.push({ name: name.replace(/[^A-Za-z0-9_-]/g, '_'), config, source: src });
      }
    }
  };
  if (!json || typeof json !== 'object') return found;
  take(json.mcpServers, source);
  if (json.projects && typeof json.projects === 'object') {
    for (const [dir, proj] of Object.entries(json.projects)) take(proj?.mcpServers, `${source} (${dir})`);
  }
  return found;
}
