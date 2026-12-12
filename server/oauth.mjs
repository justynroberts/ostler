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

const MAX_SCOPES = 12;

/**
 * Which scopes to ask for. The server's own 401 hint wins. Otherwise ask for everything it lists,
 * unless that is a whole API's catalogue (PagerDuty lists 86, write and admin included): then ask
 * for none and let the sign-in server apply its defaults, rather than request every permission.
 */
export function chooseScopes(hinted, supported) {
  if (hinted) return hinted.split(/\s+/).filter(Boolean);
  const list = Array.isArray(supported) ? supported.filter((s) => typeof s === 'string') : [];
  return list.length <= MAX_SCOPES ? list : [];
}

/** Work out where to sign in for a given MCP URL. */
export async function discover(mcpUrl) {
  const target = new URL(mcpUrl);
  const path = target.pathname.replace(/\/$/, '');

  // 1. Ask the server itself; a 401 usually points at its resource metadata.
  let resourceMeta = null;
  let hintedScope = '';
  try {
    const probe = await fetch(mcpUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'ostler', version: '1' } } }),
      signal: AbortSignal.timeout(TIMEOUT),
    });
    const challenge = probe.headers.get('www-authenticate') || '';
    const hinted = /resource_metadata="([^"]+)"/.exec(challenge)?.[1];
    hintedScope = /scope="([^"]+)"/.exec(challenge)?.[1] || '';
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
  // Servers publish this in several places and they do not always agree: PagerDuty's RFC 8414
  // document leaves out the registration endpoint that its OpenID one lists. Read every location,
  // take the endpoints from the first that has them, and the registration endpoint from any.
  const locations = [
    `${issuer.origin}/.well-known/oauth-authorization-server${issuerPath}`,
    `${issuer.origin}/.well-known/openid-configuration${issuerPath}`,
    ...(issuerPath ? [`${issuer.origin}${issuerPath}/.well-known/openid-configuration`, `${issuer.origin}${issuerPath}/.well-known/oauth-authorization-server`] : []),
  ];
  const docs = (await Promise.all(locations.map(getJson))).filter(Boolean);
  const meta = docs.find((d) => d.authorization_endpoint && d.token_endpoint);
  if (!meta) {
    throw new Error('This server does not offer an OAuth sign-in.');
  }
  const registrationEndpoint = meta.registration_endpoint || docs.find((d) => d.registration_endpoint)?.registration_endpoint || '';
  return {
    authorizationEndpoint: meta.authorization_endpoint,
    tokenEndpoint: meta.token_endpoint,
    registrationEndpoint,
    scopes: chooseScopes(hintedScope, resourceMeta?.scopes_supported),
    resource: resourceMeta?.resource || mcpUrl,
  };
}

/**
 * Register Ostler as a client (or use the one given) and build the URL the browser should open.
 * Errors carry `ownApp: true` when the server has an OAuth sign-in but Ostler cannot register
 * itself, so the UI can offer a hand-registered client ID instead.
 */
export async function begin(mcpUrl, redirectUri, own = null) {
  const found = await discover(mcpUrl);
  const ownApp = (message) => Object.assign(new Error(message), { ownApp: true });
  let client;
  if (own?.clientId) {
    client = { client_id: String(own.clientId).trim(), client_secret: String(own.clientSecret || '').trim() };
  } else if (!found.registrationEndpoint) {
    throw ownApp('This server has a sign-in, but Ostler cannot register itself with it.');
  } else {
    try {
      const res = await fetch(found.registrationEndpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          client_name: 'Ostler',
          redirect_uris: [redirectUri],
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
          token_endpoint_auth_method: 'none',
        }),
        signal: AbortSignal.timeout(TIMEOUT),
      });
      if (!res.ok) throw new Error(`it answered ${res.status} at ${found.registrationEndpoint}`);
      client = await res.json();
      if (!client?.client_id) throw new Error('it returned no client id');
    } catch (e) {
      throw ownApp(`The sign-in server would not let Ostler register (${e.message}).`);
    }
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

/** A saved API key: one header, any name, any format. Stored like a token and never shown back. */
export function keyAuth(header, value) {
  const name = String(header || '').trim();
  const v = String(value || '').trim();
  if (!/^[A-Za-z0-9-]{1,64}$/.test(name)) throw new Error('The header name can only use letters, numbers and dashes.');
  if (!v || /[\r\n]/.test(v)) throw new Error('Paste the key on one line.');
  return { kind: 'header', header: name, value: v };
}
