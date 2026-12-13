#!/usr/bin/env node
// Ostler's local backend. No dependencies: serves the built UI, keeps the server
// registry in ~/.ostler/state.json, and runs one `claude -p` process per turn.
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn as nodeSpawn } from 'node:child_process';
import { spawn, execFile, desktopConfigPath, killTree } from './spawn.mjs';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { inspect } from './mcp.mjs';
import { begin, finish, refreshIfNeeded, keyAuth } from './oauth.mjs';
import { maskConfig, restoreConfig } from './secrets.mjs';
import { applySecrets, collectSecrets, countSecrets, open as openVault, seal } from './vault.mjs';
import { DEFAULT_OTLP, cleanOtlp, publicOtlp, sendTraces } from './otlp.mjs';
import { buildArgs, buildMcpConfig, extractServers, isValidName, mapRegistry, runTracker, userMessage } from './claude.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DIST = path.join(ROOT, 'dist');
const PORT = Number(process.env.OSTLER_PORT || 4747);
const HOST = '127.0.0.1';
const CLAUDE_BIN = process.env.CLAUDE_BIN || 'claude';
const DATA_DIR = process.env.OSTLER_HOME || path.join(os.homedir(), '.ostler');
// Ostler was called Pane until 0.3.0 and kept its state in ~/.pane. Carry it across once, and
// leave the old folder alone so going back to an old build still works.
const LEGACY_DIR = path.join(os.homedir(), '.pane');
if (!process.env.OSTLER_HOME && !fs.existsSync(DATA_DIR) && fs.existsSync(path.join(LEGACY_DIR, 'state.json'))) {
  try {
    fs.cpSync(LEGACY_DIR, DATA_DIR, { recursive: true });
    fs.chmodSync(path.join(DATA_DIR, 'state.json'), 0o600);
  } catch {
    /* start empty rather than fail to start */
  }
}
const STATE_FILE = path.join(DATA_DIR, 'state.json');

const DEFAULT_STATE = {
  servers: [],
  settings: { model: '', cwd: os.homedir(), permissionMode: 'default', builtins: true },
  otlp: DEFAULT_OTLP,
};

async function readState() {
  try {
    const raw = JSON.parse(await fsp.readFile(STATE_FILE, 'utf8'));
    return {
      servers: raw.servers || [],
      settings: { ...DEFAULT_STATE.settings, ...(raw.settings || {}) },
      otlp: { ...DEFAULT_OTLP, ...(raw.otlp || {}) },
    };
  } catch {
    return structuredClone(DEFAULT_STATE);
  }
}

async function writeState(state) {
  await fsp.mkdir(DATA_DIR, { recursive: true, mode: 0o700 });
  // Server definitions can hold tokens, so keep the file private to this user.
  // Written beside the real file and renamed over it, so a reader or a crash
  // never sees half a file.
  const tmp = `${STATE_FILE}.${process.pid}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(state, null, 2), { mode: 0o600 });
  await fsp.rename(tmp, STATE_FILE);
}

// Every change to the state file goes through here, one at a time. The browser
// often sends two saves together (servers and settings), and unserialised they
// each read the old file and the later write undoes the earlier one.
let stateQueue = Promise.resolve();
function updateState(change) {
  const run = stateQueue.then(async () => {
    const state = await readState();
    await change(state);
    await writeState(state);
    return state;
  });
  stateQueue = run.catch(() => {});
  return run;
}

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 5_000_000) throw new Error('Request body too large');
    chunks.push(chunk);
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
}

// This process can start programs, so only answer pages served from this machine.
function isLocalRequest(req) {
  const host = (req.headers.host || '').replace(/:\d+$/, '');
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(host)) return false;
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname);
  } catch {
    return false;
  }
}

function claudeVersion() {
  return new Promise((resolve) => {
    execFile(CLAUDE_BIN, ['--version'], { timeout: 8000 }, (err, stdout) => {
      resolve(err ? null : String(stdout).trim());
    });
  });
}

// The browser sends the whole list back on every change. Sign-in tokens never
// leave this process, so carry them over by id, and drop them if the URL changed.
function cleanServers(list, existing = []) {
  if (!Array.isArray(list)) throw new Error('servers must be a list');
  const seen = new Set();
  const before = new Map(existing.map((s) => [s.id, s]));
  return list.map((s) => {
    if (!isValidName(s.name)) throw new Error(`"${s.name}" is not a usable name. Use letters, numbers, - and _.`);
    if (seen.has(s.name)) throw new Error(`Two servers are called "${s.name}"`);
    seen.add(s.name);
    const id = String(s.id || s.name);
    const group = typeof s.group === 'string' ? s.group.trim().slice(0, 40) : '';
    const old = before.get(id);
    const config = restoreConfig(s.config || {}, old?.config);
    const auth = old?.auth && old.config?.url === config.url ? old.auth : null;
    return { id, name: s.name, enabled: !!s.enabled, config, ...(group ? { group } : {}), ...(auth ? { auth } : {}) };
  });
}

/** What the browser is allowed to see: no tokens, and secret env vars and headers as "(saved)". */
const publicServers = (servers) =>
  servers.map(({ auth, ...rest }) => ({ ...rest, config: maskConfig(rest.config), ...(auth ? { signedIn: true, authKind: auth.kind === 'header' ? 'key' : 'oauth', ...(auth.kind === 'header' ? { authHeader: auth.header } : {}) } : {}) }));

/** The config to actually connect with: refreshes a stale token and adds it as a header. */
async function withAuth(state, target) {
  if (!target.auth || !target.config?.url) return target.config;
  if (target.auth.kind === 'header') {
    return { ...target.config, headers: { ...(target.config.headers || {}), [target.auth.header]: target.auth.value } };
  }
  try {
    const fresh = await refreshIfNeeded(target.auth);
    if (fresh !== target.auth) {
      target.auth = fresh;
      await updateState((latest) => {
        const same = latest.servers.find((s) => s.id === target.id);
        if (same) same.auth = fresh;
      });
    }
  } catch {
    /* refresh failed: try the old token, and the server will say if it wants a new sign-in */
  }
  return { ...target.config, headers: { ...(target.config.headers || {}), Authorization: `Bearer ${target.auth.accessToken}` } };
}

const pendingSignIns = new Map();

function page(res, status, title, text) {
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' });
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  res.end(
    `<!doctype html><meta charset="utf-8"><title>${esc(title)}</title><body style="font:16px/1.5 -apple-system,sans-serif;max-width:32rem;margin:18vh auto;padding:0 1.5rem;color:#22303a"><h1 style="font-size:1.25rem">${esc(title)}</h1><p>${esc(text)}</p></body>`,
  );
}

async function discover(cwd) {
  const home = os.homedir();
  const files = [
    [path.join(home, '.claude.json'), 'Claude Code'],
    [path.join(cwd || home, '.mcp.json'), 'Project .mcp.json'],
    [desktopConfigPath(home), 'Claude Desktop'],
  ];
  const found = [];
  for (const [file, label] of files) {
    try {
      found.push(...extractServers(JSON.parse(await fsp.readFile(file, 'utf8')), label));
    } catch {
      /* missing or unreadable file: nothing to import from it */
    }
  }
  return found;
}

// Runs in progress, so text can be added to one while it works.
const runs = new Map();

async function addToRun(req, res) {
  const body = await readBody(req);
  const text = String(body.text || '').trim();
  if (!text) return send(res, 400, { error: 'Type a message first.' });
  const run = runs.get(String(body.runId || ''));
  if (!run || !run.open()) return send(res, 409, { error: 'That run has already finished.' });
  run.write(text);
  return send(res, 200, { ok: true });
}

async function chat(req, res) {
  const body = await readBody(req);
  const prompt = String(body.prompt || '').trim();
  if (!prompt) return send(res, 400, { error: 'Type a message first.' });

  const state = await readState();
  const wanted = new Set(Array.isArray(body.enabled) ? body.enabled : []);
  const servers = [];
  for (const s of state.servers) {
    if (wanted.has(s.name)) servers.push({ name: s.name, config: await withAuth(state, s) });
  }
  const settings = { ...state.settings, ...(body.settings || {}) };

  let cwd = settings.cwd || os.homedir();
  if (cwd.startsWith('~')) cwd = path.join(os.homedir(), cwd.slice(1));
  if (!fs.existsSync(cwd)) return send(res, 400, { error: `Working folder not found: ${cwd}` });

  let tmpDir;
  let config;
  try {
    config = buildMcpConfig(servers);
    tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'ostler-'));
  } catch (err) {
    return send(res, 400, { error: err.message });
  }
  const configPath = path.join(tmpDir, 'mcp.json');
  await fsp.writeFile(configPath, JSON.stringify(config), { mode: 0o600 });

  const args = buildArgs({
    configPath,
    servers,
    sessionId: body.sessionId || '',
    model: settings.model,
    permissionMode: settings.permissionMode,
    builtins: settings.builtins,
  });

  res.writeHead(200, {
    'content-type': 'application/x-ndjson; charset=utf-8',
    'cache-control': 'no-store',
    'x-accel-buffering': 'no',
  });
  // Every event leaves here stamped with when it arrived. claude's own events
  // carry no times, and the waterfall is built from these.
  const emit = (obj) => res.write(JSON.stringify({ ...obj, ostler_ts: Date.now() }) + '\n');
  const runId = randomUUID();
  emit({ type: 'ostler_start', runId, servers: servers.map((s) => s.name), args: args.filter((a) => a !== configPath) });

  const env = { ...process.env };
  delete env.CLAUDECODE;
  delete env.CLAUDE_CODE_ENTRYPOINT;

  const child = spawn(CLAUDE_BIN, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
  let finished = false;
  const cleanup = () => {
    runs.delete(runId);
    clearTimeout(lateTimer);
    return fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  };

  // stdin stays open so text can be added. It closes, and claude exits, once a
  // result arrives with nothing left unread.
  const tracker = runTracker();
  let lateTimer;
  const closeInput = () => {
    if (!child.stdin.writableEnded) child.stdin.end();
  };
  runs.set(runId, {
    open: () => !finished && !child.stdin.writableEnded,
    write: (text) => {
      tracker.sent();
      child.stdin.write(userMessage(text));
    },
  });
  const watch = (event) => {
    clearTimeout(lateTimer);
    if (tracker.saw(event)) closeInput();
    // A result with a message still unread: claude should start another turn
    // for it. If it never does, do not leave the run hanging.
    else if (event.type === 'result') lateTimer = setTimeout(closeInput, 20_000);
  };

  child.on('error', (err) => {
    finished = true;
    emit({
      type: 'ostler_error',
      message:
        err.code === 'ENOENT'
          ? `Could not find "${CLAUDE_BIN}" on your PATH. Install Claude Code, or start Ostler with CLAUDE_BIN=/full/path/to/claude.`
          : err.message,
    });
    res.end();
    cleanup();
  });

  child.stdin.on('error', () => {});
  tracker.sent();
  child.stdin.write(userMessage(prompt));

  let buffer = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line) continue;
      let event;
      try {
        event = JSON.parse(line);
      } catch {
        res.write(line + '\n');
        continue;
      }
      event.ostler_ts = Date.now();
      res.write(JSON.stringify(event) + '\n');
      watch(event);
    }
  });

  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    stderr = (stderr + chunk).slice(-4000);
  });

  child.on('close', (code, signal) => {
    if (finished) return;
    finished = true;
    if (buffer.trim()) res.write(buffer.trim() + '\n');
    emit({ type: 'ostler_exit', code, signal, stderr: stderr.trim() });
    res.end();
    cleanup();
  });

  // Stop button or closed tab: end the run.
  res.on('close', () => {
    if (!finished) killTree(child, 'SIGTERM');
  });
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.png': 'image/png',
};

async function serveStatic(req, res, pathname) {
  let file = path.normalize(path.join(DIST, decodeURIComponent(pathname)));
  if (!file.startsWith(DIST)) return send(res, 403, { error: 'Forbidden' });
  try {
    if ((await fsp.stat(file)).isDirectory()) file = path.join(file, 'index.html');
  } catch {
    file = path.join(DIST, 'index.html');
  }
  try {
    const data = await fsp.readFile(file);
    const hashed = file.includes(`${path.sep}assets${path.sep}`);
    res.writeHead(200, {
      'content-type': MIME[path.extname(file)] || 'application/octet-stream',
      'cache-control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    res.end(data);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('Ostler has not been built yet. Run: npm start');
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  try {
    if (!isLocalRequest(req)) return send(res, 403, { error: 'Ostler only answers requests from this machine.' });

    if (url.pathname === '/api/state' && req.method === 'GET') {
      const state = await readState();
      return send(res, 200, {
        servers: publicServers(state.servers),
        settings: state.settings,
        otlp: publicOtlp(state.otlp),
        claude: { bin: CLAUDE_BIN, version: await claudeVersion() },
        home: os.homedir(),
        arch: process.arch,
      });
    }
    if (url.pathname === '/api/servers' && req.method === 'PUT') {
      const { servers } = await readBody(req);
      const state = await updateState((s) => {
        s.servers = cleanServers(servers, s.servers);
      });
      return send(res, 200, { servers: publicServers(state.servers) });
    }
    if (url.pathname === '/api/oauth/start' && req.method === 'POST') {
      const state = await readState();
      const { name, clientId, clientSecret } = await readBody(req);
      const target = state.servers.find((s) => s.name === name);
      if (!target?.config?.url) return send(res, 400, { error: 'Only remote servers have a sign-in.' });
      const redirectUri = `http://localhost:${PORT}/oauth/callback`;
      try {
        const started = await begin(target.config.url, redirectUri, clientId ? { clientId, clientSecret } : null);
        pendingSignIns.set(started.state, { id: target.id, pending: started.pending, at: Date.now() });
        for (const [key, value] of pendingSignIns) if (Date.now() - value.at > 15 * 60_000) pendingSignIns.delete(key);
        return send(res, 200, { url: started.url });
      } catch (err) {
        return send(res, 502, { error: err.message, ownApp: !!err.ownApp, redirectUri });
      }
    }
    if (url.pathname === '/api/auth/key' && req.method === 'POST') {
      const { name, header, value } = await readBody(req);
      let auth;
      try {
        auth = keyAuth(header, value);
      } catch (err) {
        return send(res, 400, { error: err.message });
      }
      let found = false;
      const state = await updateState((s) => {
        const target = s.servers.find((x) => x.name === name);
        if (target?.config?.url) {
          target.auth = auth;
          found = true;
        }
      });
      if (!found) return send(res, 404, { error: 'Only remote servers take a key here. For a local command, add it as an env var under Edit.' });
      return send(res, 200, { servers: publicServers(state.servers) });
    }
    if (url.pathname === '/api/oauth/signout' && req.method === 'POST') {
      const { name } = await readBody(req);
      const state = await updateState((s) => {
        const target = s.servers.find((x) => x.name === name);
        if (target) delete target.auth;
      });
      return send(res, 200, { servers: publicServers(state.servers) });
    }
    if (url.pathname === '/oauth/callback' && req.method === 'GET') {
      const waiting = pendingSignIns.get(url.searchParams.get('state') || '');
      const code = url.searchParams.get('code');
      if (!waiting || !code) {
        return page(res, 400, 'Sign-in did not complete', url.searchParams.get('error_description') || url.searchParams.get('error') || 'This sign-in link is not one Ostler started, or it has expired. Go back to Ostler and choose Sign in again.');
      }
      pendingSignIns.delete(url.searchParams.get('state'));
      try {
        const auth = await finish(waiting.pending, code);
        let target;
        await updateState((s) => {
          target = s.servers.find((x) => x.id === waiting.id);
          if (target) target.auth = auth;
        });
        if (!target) return page(res, 404, 'Server removed', 'That server is no longer in Ostler, so the sign-in was discarded.');
        return page(res, 200, `Signed in to ${target.name}`, 'You can close this tab and go back to Ostler.');
      } catch (err) {
        return page(res, 502, 'Sign-in did not complete', err.message);
      }
    }
    if (url.pathname === '/api/settings' && req.method === 'PUT') {
      const next = (await readBody(req)).settings || {};
      const state = await updateState((s) => {
        s.settings = {
          model: String(next.model || '').trim(),
          cwd: String(next.cwd || os.homedir()).trim(),
          permissionMode: ['default', 'acceptEdits', 'bypassPermissions'].includes(next.permissionMode) ? next.permissionMode : 'default',
          builtins: next.builtins !== false,
        };
      });
      return send(res, 200, { settings: state.settings });
    }
    if (url.pathname === '/api/otlp' && req.method === 'PUT') {
      const next = (await readBody(req)).otlp || {};
      const state = await updateState((s) => {
        s.otlp = cleanOtlp(next, s.otlp);
      });
      return send(res, 200, { otlp: publicOtlp(state.otlp) });
    }
    if (url.pathname === '/api/otlp/send' && req.method === 'POST') {
      const body = await readBody(req);
      const state = await readState();
      // A draft from the settings dialog ("Send a test") is used as typed, with
      // "(saved)" header values filled in from what is stored.
      const target = body.config ? cleanOtlp(body.config, state.otlp) : state.otlp;
      try {
        return send(res, 200, await sendTraces(target, body.payload || { resourceSpans: [] }));
      } catch (err) {
        return send(res, 502, { error: err.message });
      }
    }
    if (url.pathname === '/api/vault/export' && req.method === 'POST') {
      // The sealed keys for a setup export. The browser gets the blob, never what is in it.
      const { passphrase } = await readBody(req);
      const payload = collectSecrets(await readState());
      try {
        return send(res, 200, { vault: await seal(payload, passphrase), count: countSecrets(payload) });
      } catch (err) {
        return send(res, 400, { error: err.message });
      }
    }
    if (url.pathname === '/api/vault/import' && req.method === 'POST') {
      // With check set, only says whether the passphrase opens the blob, so a wrong one is
      // caught before the servers in the file are saved.
      const { vault, passphrase, check } = await readBody(req);
      let payload;
      try {
        payload = await openVault(vault, passphrase);
      } catch (err) {
        return send(res, 400, { error: err.message });
      }
      if (check) return send(res, 200, { count: countSecrets(payload) });
      let applied = 0;
      const state = await updateState((s) => {
        applied = applySecrets(s, payload);
      });
      return send(res, 200, { applied, servers: publicServers(state.servers), otlp: publicOtlp(state.otlp) });
    }
    if (url.pathname === '/api/discover' && req.method === 'GET') {
      const state = await readState();
      return send(res, 200, { found: await discover(state.settings.cwd) });
    }
    if (url.pathname === '/api/inspect' && req.method === 'POST') {
      const state = await readState();
      const { name } = await readBody(req);
      const target = state.servers.find((s) => s.name === name);
      if (!target) return send(res, 404, { error: `No server called ${name}.` });
      let cwd = state.settings.cwd || os.homedir();
      if (cwd.startsWith('~')) cwd = path.join(os.homedir(), cwd.slice(1));
      try {
        const found = await inspect(await withAuth(state, target), { cwd: fs.existsSync(cwd) ? cwd : os.homedir() });
        return send(res, 200, {
          tools: found.tools.map((t) => ({ name: t.name, description: t.description || t.title || '', inputSchema: t.inputSchema || {} })),
          prompts: found.prompts.map((p) => ({ name: p.name, description: p.description || p.title || '', arguments: p.arguments || [] })),
          resources: found.resources.map((r) => ({ name: r.name || r.uri, uri: r.uri, description: r.description || '' })),
          instructions: found.instructions,
        });
      } catch (err) {
        return send(res, 502, { error: err.message || 'Could not reach the server.', needsAuth: !!err.needsAuth });
      }
    }
    if (url.pathname === '/api/registry' && req.method === 'GET') {
      const upstream = new URL('https://registry.modelcontextprotocol.io/v0/servers');
      upstream.searchParams.set('limit', '40');
      upstream.searchParams.set('version', 'latest');
      const q = (url.searchParams.get('q') || '').trim();
      if (q) upstream.searchParams.set('search', q);
      try {
        const r = await fetch(upstream, { signal: AbortSignal.timeout(9000), headers: { accept: 'application/json' } });
        if (!r.ok) throw new Error(`The MCP Registry answered ${r.status}`);
        return send(res, 200, { results: mapRegistry(await r.json()) });
      } catch (err) {
        return send(res, 502, { error: `Could not reach the MCP Registry. ${err.message || ''}`.trim() });
      }
    }
    if (url.pathname === '/api/chat/add' && req.method === 'POST') return await addToRun(req, res);
    if (url.pathname === '/api/chat' && req.method === 'POST') return await chat(req, res);
    if (url.pathname.startsWith('/api/')) return send(res, 404, { error: 'Unknown endpoint' });

    return await serveStatic(req, res, url.pathname);
  } catch (err) {
    if (!res.headersSent) send(res, 400, { error: err.message || 'Something went wrong' });
    else res.end();
  }
});

server.listen(PORT, HOST, () => {
  const address = `http://${HOST === '127.0.0.1' ? 'localhost' : HOST}:${PORT}`;
  console.log(`Ostler is running at ${address}`);
  console.log(`Servers and settings live in ${STATE_FILE}`);
  if (process.argv.includes('--open')) {
    const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start' : 'xdg-open';
    nodeSpawn(opener, [address], { stdio: 'ignore', detached: true, shell: process.platform === 'win32' }).on('error', () => {});
  }
});
