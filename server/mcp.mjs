// A minimal MCP client that does one thing: connect, ask for the tool list, leave.
import { spawn } from 'node:child_process';

const PROTOCOL = '2025-06-18';
const INIT = { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'pane', version: '0.1.0' } };
const MAX_PAGES = 10;

const tail = (text) => (text.trim() ? ` Last output: ${text.trim().split('\n').slice(-3).join(' | ')}` : '');

export async function listTools(config, { cwd, timeoutMs = 45000 } = {}) {
  if (config?.url) {
    if (config.type === 'sse') {
      throw new Error('Pane cannot list tools over the older SSE transport. Run a turn with this server on and its tools will show here.');
    }
    return listHttp(config, timeoutMs);
  }
  if (!config?.command) throw new Error('This server has neither a command nor a URL.');
  return listStdio(config, cwd, timeoutMs);
}

function listStdio(config, cwd, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(config.command, config.args || [], {
      cwd,
      env: { ...process.env, ...(config.env || {}) },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const tools = [];
    let buffer = '';
    let stderr = '';
    let done = false;

    const finish = (error, value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child.kill();
      if (error) reject(error);
      else resolve(value);
    };
    const timer = setTimeout(
      () => finish(new Error(`No answer after ${Math.round(timeoutMs / 1000)}s.${tail(stderr)}`)),
      timeoutMs,
    );
    const write = (msg) => child.stdin.write(JSON.stringify(msg) + '\n');

    child.on('error', (e) => finish(new Error(e.code === 'ENOENT' ? `Command not found: ${config.command}` : e.message)));
    child.on('close', (code) => finish(new Error(`The server exited (code ${code}) before listing its tools.${tail(stderr)}`)));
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
        if (msg.error) return finish(new Error(msg.error.message || 'The server returned an error.'));
        if (msg.id === 1) {
          write({ jsonrpc: '2.0', method: 'notifications/initialized' });
          write({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
        } else if (typeof msg.id === 'number' && msg.id >= 2) {
          tools.push(...(msg.result?.tools || []));
          const cursor = msg.result?.nextCursor;
          if (cursor && msg.id < MAX_PAGES + 1) write({ jsonrpc: '2.0', id: msg.id + 1, method: 'tools/list', params: { cursor } });
          else finish(null, tools);
        }
      }
    });

    write({ jsonrpc: '2.0', id: 1, method: 'initialize', params: INIT });
  });
}

async function post(config, session, body, timeoutMs, initialised) {
  const headers = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    ...(initialised ? { 'mcp-protocol-version': PROTOCOL } : {}),
    ...(config.headers || {}),
    ...(session ? { 'mcp-session-id': session } : {}),
  };
  let res;
  try {
    res = await fetch(config.url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    throw new Error(`Could not reach ${config.url}. ${e.cause?.code || e.message}`);
  }
  if (res.status === 401 || res.status === 403) {
    throw new Error('The server wants you signed in. Add a token header under Edit, or use a server that takes one.');
  }
  if (!res.ok) throw new Error(`The server answered ${res.status} ${res.statusText}.`);
  const sid = res.headers.get('mcp-session-id') || session;
  if (body.id === undefined) {
    await res.body?.cancel().catch(() => {});
    return { sid };
  }
  if ((res.headers.get('content-type') || '').includes('text/event-stream')) {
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
            return { sid, msg };
          }
        } catch {
          /* keep-alive or partial event */
        }
      }
    }
    throw new Error('The server closed the stream without answering.');
  }
  return { sid, msg: await res.json() };
}

async function listHttp(config, timeoutMs) {
  const check = (msg) => {
    if (msg?.error) throw new Error(msg.error.message || 'The server returned an error.');
    return msg?.result || {};
  };
  let { sid, msg } = await post(config, '', { jsonrpc: '2.0', id: 1, method: 'initialize', params: INIT }, timeoutMs, false);
  check(msg);
  ({ sid } = await post(config, sid, { jsonrpc: '2.0', method: 'notifications/initialized' }, timeoutMs, true));
  const tools = [];
  let cursor;
  for (let page = 0; page < MAX_PAGES; page++) {
    ({ sid, msg } = await post(config, sid, { jsonrpc: '2.0', id: 2 + page, method: 'tools/list', params: cursor ? { cursor } : {} }, timeoutMs, true));
    const result = check(msg);
    tools.push(...(result.tools || []));
    cursor = result.nextCursor;
    if (!cursor) break;
  }
  return tools;
}
