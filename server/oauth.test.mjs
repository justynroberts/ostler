import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { begin, finish, refreshIfNeeded, chooseScopes, keyAuth } from './oauth.mjs';
import { inspect } from './mcp.mjs';

// One local server playing three parts: the MCP endpoint, its resource metadata and the sign-in server.
function fakeProvider() {
  const seen = { challenge: '', registered: null };
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      const base = `http://127.0.0.1:${server.address().port}`;
      const url = new URL(req.url, base);
      let body = '';
      for await (const chunk of req) body += chunk;
      const json = (status, obj, headers = {}) => {
        res.writeHead(status, { 'content-type': 'application/json', ...headers });
        res.end(JSON.stringify(obj));
      };

      if (url.pathname === '/mcp') {
        if (req.headers.authorization !== 'Bearer access-2' && req.headers.authorization !== 'Bearer access-1') {
          return json(401, {}, { 'www-authenticate': `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"` });
        }
        const msg = JSON.parse(body);
        if (msg.id === undefined) return json(202, {});
        const result =
          msg.method === 'initialize'
            ? { protocolVersion: '2025-06-18', capabilities: { tools: {}, prompts: {} }, instructions: 'Always pass a time range.' }
            : msg.method === 'prompts/list'
              ? { prompts: [{ name: 'triage', description: 'Triage an incident', arguments: [{ name: 'id', required: true }] }] }
              : { tools: [{ name: 'query_logs' }] };
        return json(200, { jsonrpc: '2.0', id: msg.id, result });
      }
      if (url.pathname === '/.well-known/oauth-protected-resource/mcp') {
        return json(200, { resource: `${base}/mcp`, authorization_servers: [base], scopes_supported: ['read'] });
      }
      if (url.pathname === '/.well-known/oauth-authorization-server') {
        return json(200, { authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token`, registration_endpoint: `${base}/register` });
      }
      if (url.pathname === '/register') {
        seen.registered = JSON.parse(body);
        return json(201, { client_id: 'client-abc' });
      }
      if (url.pathname === '/token') {
        const form = new URLSearchParams(body);
        if (form.get('grant_type') === 'authorization_code') {
          const ok = crypto.createHash('sha256').update(form.get('code_verifier')).digest('base64url') === seen.challenge;
          if (!ok || form.get('code') !== 'the-code') return json(400, { error: 'invalid_grant' });
          return json(200, { access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 30 });
        }
        if (form.get('refresh_token') === 'refresh-1') return json(200, { access_token: 'access-2', expires_in: 3600 });
        return json(400, { error: 'invalid_grant' });
      }
      json(404, {});
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, seen, base: `http://127.0.0.1:${server.address().port}` }));
  });
}

test('signs in with discovery, registration and PKCE, then refreshes', async () => {
  const { server, seen, base } = await fakeProvider();
  try {
    const mcpUrl = `${base}/mcp`;
    await assert.rejects(inspect({ type: 'http', url: mcpUrl }, { timeoutMs: 5000 }), (e) => e.needsAuth === true);

    const started = await begin(mcpUrl, 'http://localhost:4747/oauth/callback');
    const authUrl = new URL(started.url);
    assert.equal(authUrl.pathname, '/authorize');
    assert.equal(authUrl.searchParams.get('client_id'), 'client-abc');
    assert.equal(authUrl.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(authUrl.searchParams.get('resource'), mcpUrl);
    assert.equal(authUrl.searchParams.get('scope'), 'read');
    assert.deepEqual(seen.registered.redirect_uris, ['http://localhost:4747/oauth/callback']);
    seen.challenge = authUrl.searchParams.get('code_challenge');

    const auth = await finish(started.pending, 'the-code');
    assert.equal(auth.accessToken, 'access-1');

    // The token is inside the refresh window, so it should be swapped for a new one.
    const fresh = await refreshIfNeeded(auth);
    assert.equal(fresh.accessToken, 'access-2');
    assert.equal(fresh.refreshToken, 'refresh-1');
    assert.equal(await refreshIfNeeded(fresh), fresh);

    const seenByModel = await inspect({ type: 'http', url: mcpUrl, headers: { Authorization: `Bearer ${fresh.accessToken}` } }, { timeoutMs: 5000 });
    assert.deepEqual(seenByModel.tools.map((t) => t.name), ['query_logs']);
    assert.deepEqual(seenByModel.prompts.map((p) => p.name), ['triage']);
    assert.equal(seenByModel.instructions, 'Always pass a time range.');
  } finally {
    server.close();
  }
});

test('a server with no OAuth metadata gives a clear next step', async () => {
  const server = http.createServer((_req, res) => {
    res.writeHead(404);
    res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    await assert.rejects(begin(`http://127.0.0.1:${server.address().port}/mcp`, 'http://localhost:4747/oauth/callback'), /does not offer an OAuth sign-in/);
  } finally {
    server.close();
  }
});

// Shaped like PagerDuty: the issuer has a path, the RFC 8414 document has no registration endpoint
// and only the OpenID document under the issuer path lists it, and the resource lists every scope.
test('finds a registration endpoint listed only in a second metadata document', async () => {
  let registered = null;
  const scopes = Array.from({ length: 40 }, (_, i) => `scope${i}.write`);
  const server = http.createServer(async (req, res) => {
    const base = `http://127.0.0.1:${server.address().port}`;
    const url = new URL(req.url, base);
    let body = '';
    for await (const chunk of req) body += chunk;
    const json = (status, obj, headers = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', ...headers });
      res.end(JSON.stringify(obj));
    };
    const issuer = `${base}/global/oauth/anonymous`;
    const endpoints = { issuer, authorization_endpoint: `${base}/global/oauth/authorize`, token_endpoint: `${base}/global/oauth/token` };
    if (url.pathname === '/mcp') return json(401, {}, { 'www-authenticate': `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"` });
    if (url.pathname === '/.well-known/oauth-protected-resource/mcp') return json(200, { resource: `${base}/mcp`, authorization_servers: [issuer], scopes_supported: scopes });
    if (url.pathname === '/.well-known/oauth-authorization-server/global/oauth/anonymous') return json(200, endpoints);
    if (url.pathname === '/global/oauth/anonymous/.well-known/openid-configuration') return json(200, { ...endpoints, registration_endpoint: `${base}/global/oauth-registration` });
    if (url.pathname === '/global/oauth-registration') {
      registered = JSON.parse(body);
      return json(201, { client_id: 'pd-client' });
    }
    json(404, {});
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const started = await begin(`${base}/mcp`, 'http://localhost:4747/oauth/callback');
    const authUrl = new URL(started.url);
    assert.equal(authUrl.pathname, '/global/oauth/authorize');
    assert.equal(authUrl.searchParams.get('client_id'), 'pd-client');
    assert.equal(authUrl.searchParams.get('scope'), null, 'a 40-scope catalogue is not requested wholesale');
    assert.equal(started.pending.tokenEndpoint, `${base}/global/oauth/token`);
    assert.equal(registered.client_name, 'Ostler');
  } finally {
    server.close();
  }
});

test('chooseScopes prefers the 401 hint and skips a whole catalogue', () => {
  assert.deepEqual(chooseScopes('read  write', ['a', 'b']), ['read', 'write']);
  assert.deepEqual(chooseScopes('', ['read']), ['read']);
  assert.deepEqual(chooseScopes('', Array.from({ length: 13 }, (_, i) => `s${i}`)), []);
  assert.deepEqual(chooseScopes('', undefined), []);
});

test('without registration, sign-in asks for your own app, and a given client id skips registration', async () => {
  const server = http.createServer((req, res) => {
    const base = `http://127.0.0.1:${server.address().port}`;
    const json = (status, obj) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(obj));
    };
    if (req.url === '/.well-known/oauth-authorization-server') return json(200, { authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token` });
    json(404, {});
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const mcpUrl = `http://127.0.0.1:${server.address().port}/mcp`;
    await assert.rejects(begin(mcpUrl, 'http://localhost:4747/oauth/callback'), (e) => e.ownApp === true);
    const started = await begin(mcpUrl, 'http://localhost:4747/oauth/callback', { clientId: ' my-app ', clientSecret: 's3cret' });
    assert.equal(new URL(started.url).searchParams.get('client_id'), 'my-app');
    assert.equal(started.pending.clientSecret, 's3cret');
  } finally {
    server.close();
  }
});

test('keyAuth takes any header name and refuses ones that would break the request', () => {
  assert.deepEqual(keyAuth('Authorization', ' Token token=abc '), { kind: 'header', header: 'Authorization', value: 'Token token=abc' });
  assert.deepEqual(keyAuth('X-API-Key', 'k'), { kind: 'header', header: 'X-API-Key', value: 'k' });
  assert.throws(() => keyAuth('Bad Header', 'k'), /header name/);
  assert.throws(() => keyAuth('Authorization', 'a\nb'), /one line/);
  assert.throws(() => keyAuth('Authorization', '  '), /one line/);
});
