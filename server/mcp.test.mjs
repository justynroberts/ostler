import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listTools } from './mcp.mjs';

const fixture = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'stdio-server.mjs');

test('lists tools from a stdio server, following pages', async () => {
  const tools = await listTools({ command: process.execPath, args: [fixture] }, { timeoutMs: 10000 });
  assert.deepEqual(tools.map((t) => t.name), ['list_incidents', 'get_incident']);
  assert.deepEqual(tools[1].inputSchema.required, ['id']);
});

test('a missing command gives a readable error', async () => {
  await assert.rejects(listTools({ command: 'definitely-not-a-real-command-xyz' }, { timeoutMs: 5000 }), /Command not found/);
});

function serve(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      let body = '';
      for await (const chunk of req) body += chunk;
      handler(JSON.parse(body), req, res);
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

test('lists tools from a streamable HTTP server that answers over SSE', async () => {
  const seenSessions = [];
  const server = await serve((msg, req, res) => {
    seenSessions.push(req.headers['mcp-session-id'] || '');
    if (msg.id === undefined) {
      res.writeHead(202);
      return res.end();
    }
    const result = msg.method === 'initialize' ? { protocolVersion: '2025-06-18', capabilities: {} } : { tools: [{ name: 'query_logs' }] };
    res.writeHead(200, { 'content-type': 'text/event-stream', 'mcp-session-id': 'sess-1' });
    res.end(`event: message\r\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result })}\r\n\r\n`);
  });
  try {
    const url = `http://127.0.0.1:${server.address().port}/mcp`;
    const tools = await listTools({ type: 'http', url, headers: { Authorization: 'Bearer t' } }, { timeoutMs: 5000 });
    assert.deepEqual(tools.map((t) => t.name), ['query_logs']);
    assert.deepEqual(seenSessions, ['', 'sess-1', 'sess-1']);
  } finally {
    server.close();
  }
});

test('a 401 is reported as a sign-in problem', async () => {
  const server = await serve((_msg, _req, res) => {
    res.writeHead(401);
    res.end();
  });
  try {
    const url = `http://127.0.0.1:${server.address().port}/mcp`;
    await assert.rejects(listTools({ type: 'http', url }, { timeoutMs: 5000 }), /signed in/);
  } finally {
    server.close();
  }
});
