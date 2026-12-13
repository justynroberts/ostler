// A minimal MCP client that does one thing: connect, ask what the server offers, leave.
import { spawn, killTree } from './spawn.mjs';

const PROTOCOL = '2025-06-18';
const INIT = { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'ostler', version: '0.1.0' } };
const MAX_PAGES = 10;

const tail = (text) => (text.trim() ? ` Last output: ${text.trim().split('\n').slice(-3).join(' | ')}` : '');

/** Everything a server contributes: tools, prompt templates, resources and its instructions. */
export async function inspect(config, { cwd, timeoutMs = 45000 } = {}) {
  let session;
  if (config?.url) {
    if (config.type === 'sse') {
      throw new Error('Ostler cannot inspect servers on the older SSE transport. Run a turn with this server on and its tools will show here.');
    }
    session = httpSession(config, timeoutMs);
  } else if (config?.command) {
    session = stdioSession(config, cwd, timeoutMs);
  } else {
    throw new Error('This server has neither a command nor a URL.');
  }

  try {
    const init = await session.request('initialize', INIT);
    await session.notify('notifications/initialized');
    const caps = init.capabilities || {};
    const all = async (method, key) => {
      const items = [];
      let cursor;
      for (let page = 0; page < MAX_PAGES; page++) {
        const result = await session.request(method, cursor ? { cursor } : {});
        items.push(...(result[key] || []));
        cursor = result.nextCursor;
        if (!cursor) break;
      }
      return items;
    };
    const optional = (wanted, method, key) => (wanted ? all(method, key).catch(() => []) : []);

    const tools = caps.tools ? await all('tools/list', 'tools') : await all('tools/list', 'tools').catch(() => []);
    const prompts = await optional(caps.prompts, 'prompts/list', 'prompts');
    const resources = await optional(caps.resources, 'resources/list', 'resources');
    return { tools, prompts, resources, instructions: init.instructions || '', serverInfo: init.serverInfo || null };
  } finally {
    session.close();
  }
}

export const listTools = async (config, options) => (await inspect(config, options)).tools;

function stdioSession(config, cwd, timeoutMs) {
  const child = spawn(config.command, config.args || [], {
    cwd,
    env: { ...process.env, ...(config.env || {}) },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const pending = new Map();
  let nextId = 1;
  let buffer = '';
  let stderr = '';
  let dead = null;

  const fail = (error) => {
    if (dead) return;
    dead = error;
    for (const p of pending.values()) p.reject(error);
    pending.clear();
  };
  const write = (msg) => child.stdin.write(JSON.stringify(msg) + '\n');
  const timer = setTimeout(() => fail(new Error(`No answer after ${Math.round(timeoutMs / 1000)}s.${tail(stderr)}`)), timeoutMs);

  child.on('error', (e) => fail(new Error(e.code === 'ENOENT' ? `Command not found: ${config.command}` : e.message)));
  child.on('close', (code) => fail(new Error(`The server exited (code ${code}) before answering.${tail(stderr)}`)));
  child.stdin.on('error', () => {});
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (d) => {
    stderr = (stderr + d).slice(-1500);
  });
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue; // servers sometimes log to stdout
      }
      if (msg.method) {
        // A request from the server (ping, roots/list). Answer so it does not stall.
        if (msg.id !== undefined) {
          write({ jsonrpc: '2.0', id: msg.id, ...(msg.method === 'ping' ? { result: {} } : { error: { code: -32601, message: 'Not supported' } }) });
        }
        continue;
      }
      const p = pending.get(msg.id);
      if (!p) continue;
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message || 'The server returned an error.'));
      else p.resolve(msg.result || {});
    }
  });

  return {
    request(method, params) {
      if (dead) return Promise.reject(dead);
      const id = nextId++;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        write({ jsonrpc: '2.0', id, method, params });
      });
    },
    async notify(method) {
      if (!dead) write({ jsonrpc: '2.0', method });
    },
    close() {
      clearTimeout(timer);
      dead = dead || new Error('Closed');
      killTree(child);
    },
  };
}

function httpSession(config, timeoutMs) {
  let sid = '';
  let nextId = 1;
  let initialised = false;

  const post = async (body) => {
    const headers = {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...(initialised ? { 'mcp-protocol-version': PROTOCOL } : {}),
      ...(config.headers || {}),
      ...(sid ? { 'mcp-session-id': sid } : {}),
    };
    let res;
    try {
      res = await fetch(config.url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      throw new Error(`Could not reach ${config.url}. ${e.cause?.code || e.message}`);
    }
    if (res.status === 401 || res.status === 403) {
      const error = new Error('This server wants you signed in.');
      error.needsAuth = true;
      throw error;
    }
    if (!res.ok) throw new Error(`The server answered ${res.status} ${res.statusText}.`);
    sid = res.headers.get('mcp-session-id') || sid;
    if (body.id === undefined) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    if (!(res.headers.get('content-type') || '').includes('text/event-stream')) return res.json();

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let at;
      while ((at = buffer.indexOf('\n\n')) >= 0) {
        const event = buffer.slice(0, at);
        buffer = buffer.slice(at + 2);
        const data = event.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('\n');
        if (!data) continue;
        try {
          const msg = JSON.parse(data);
          if (msg.id === body.id) {
            reader.cancel().catch(() => {});
            return msg;
          }
        } catch {
          /* keep-alive or partial event */
        }
      }
    }
    throw new Error('The server closed the stream without answering.');
  };

  return {
    async request(method, params) {
      const msg = await post({ jsonrpc: '2.0', id: nextId++, method, params });
      if (msg?.error) throw new Error(msg.error.message || 'The server returned an error.');
      if (method === 'initialize') initialised = true;
      return msg?.result || {};
    },
    async notify(method) {
      await post({ jsonrpc: '2.0', method });
    },
    close() {},
  };
}
