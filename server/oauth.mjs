// OAuth sign-in for remote MCP servers: discovery, dynamic client registration,
// PKCE authorisation code flow and refresh. Tokens end up as a Bearer header.
import crypto from 'node:crypto';

const TIMEOUT = 12000;

async function getJson(url) {
  try {
    const res = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT) });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** Work out where to sign in for a given MCP URL. */
export async function discover(mcpUrl) {
  const target = new URL(mcpUrl);
  const path = target.pathname.replace(/\/$/, '');

  // 1. Ask the server itself; a 401 usually points at its resource metadata.
  let resourceMeta = null;
  try {
    const probe = await fetch(mcpUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'pane', version: '0.1.0' } } }),
      signal: AbortSignal.timeout(TIMEOUT),
    });
    const hinted = /resource_metadata="([^"]+)"/.exec(probe.headers.get('www-authenticate') || '')?.[1];
    await probe.body?.cancel().catch(() => {});
    if (hinted) resourceMeta = await getJson(hinted);
  } catch {
    /* fall through to the well-known locations */
  }
  if (!resourceMeta) {
    resourceMeta =
      (path && (await getJson(`${target.origin}/.well-known/oauth-protected-resource${path}`))) ||
      (await getJson(`${target.origin}/.well-known/oauth-protected-resource`));
  }

  // 2. Find the authorisation server's metadata.
  const issuer = new URL(resourceMeta?.authorization_servers?.[0] || target.origin);
  const issuerPath = issuer.pathname.replace(/\/$/, '');
  const meta =
    (await getJson(`${issuer.origin}/.well-known/oauth-authorization-server${issuerPath}`)) ||
    (await getJson(`${issuer.origin}/.well-known/openid-configuration${issuerPath}`)) ||
    (issuerPath && (await getJson(`${issuer.origin}${issuerPath}/.well-known/openid-configuration`))) ||
    null;
  if (!meta?.authorization_endpoint || !meta?.token_endpoint) {
    throw new Error('This server does not advertise an OAuth sign-in. Add a token under Edit instead.');
  }
  return {
    authorizationEndpoint: meta.authorization_endpoint,
    tokenEndpoint: meta.token_endpoint,
    registrationEndpoint: meta.registration_endpoint || '',
    scopes: resourceMeta?.scopes_supported || [],
    resource: resourceMeta?.resource || mcpUrl,
  };
}

/** Register Pane as a client and build the URL the browser should open. */
export async function begin(mcpUrl, redirectUri) {
  const found = await discover(mcpUrl);
  if (!found.registrationEndpoint) {
    throw new Error('This server needs an app registered by hand before sign-in. Add a token under Edit instead.');
  }
  let client;
  try {
    const res = await fetch(found.registrationEndpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        client_name: 'Pane',
        redirect_uris: [redirectUri],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      }),
      signal: AbortSignal.timeout(TIMEOUT),
    });
    if (!res.ok) throw new Error(`registration answered ${res.status}`);
    client = await res.json();
  } catch (e) {
    throw new Error(`Could not register with the sign-in server (${e.message}). Add a token under Edit instead.`);
  }

  const verifier = b64url(crypto.randomBytes(48));
  const state = b64url(crypto.randomBytes(24));
  const url = new URL(found.authorizationEndpoint);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', client.client_id);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('code_challenge', b64url(crypto.createHash('sha256').update(verifier).digest()));
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('state', state);
  url.searchParams.set('resource', found.resource);
  if (found.scopes.length) url.searchParams.set('scope', found.scopes.join(' '));

  return {
    url: url.toString(),
    state,
    pending: {
      verifier,
      redirectUri,
      clientId: client.client_id,
      clientSecret: client.client_secret || '',
      tokenEndpoint: found.tokenEndpoint,
      resource: found.resource,
    },
  };
}

async function tokenRequest(auth, params) {
  const body = new URLSearchParams({ ...params, client_id: auth.clientId, resource: auth.resource });
  if (auth.clientSecret) body.set('client_secret', auth.clientSecret);
  const res = await fetch(auth.tokenEndpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body,
    signal: AbortSignal.timeout(TIMEOUT),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.access_token) {
    throw new Error(json.error_description || json.error || `The sign-in server answered ${res.status}.`);
  }
  return {
    clientId: auth.clientId,
    clientSecret: auth.clientSecret || '',
    tokenEndpoint: auth.tokenEndpoint,
    resource: auth.resource,
    accessToken: json.access_token,
    refreshToken: json.refresh_token || auth.refreshToken || '',
    expiresAt: json.expires_in ? Date.now() + Number(json.expires_in) * 1000 : 0,
  };
}

/** Swap the code from the callback for tokens. */
export const finish = (pending, code) =>
  tokenRequest(pending, { grant_type: 'authorization_code', code, redirect_uri: pending.redirectUri, code_verifier: pending.verifier });

/** Returns fresh auth if the token is about to expire, otherwise the same object. */
export async function refreshIfNeeded(auth) {
  if (!auth?.expiresAt || auth.expiresAt - Date.now() > 60_000) return auth;
  if (!auth.refreshToken) return auth;
  return tokenRequest(auth, { grant_type: 'refresh_token', refresh_token: auth.refreshToken });
}
