// Where traces go: one OTLP/HTTP collector, kept in state.json beside the
// servers. Header values (API tokens) stay in this process; the browser only
// ever sees their names.

export const SAVED = '(saved)';
const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$/;

export const DEFAULT_OTLP = { endpoint: '', headers: {}, auto: false };

/**
 * The URL to POST to. A bare host (https://collector:4318) gets the standard
 * /v1/traces path; anything with a path of its own is used as given.
 */
export function tracesUrl(endpoint) {
  const url = new URL(String(endpoint).trim());
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('The collector address must start with http:// or https://');
  if (url.pathname === '/' || url.pathname === '') url.pathname = '/v1/traces';
  return url.toString();
}

/**
 * Header lines as typed ("Name: value", one per line) into a map. A value left
 * as "(saved)" keeps what was stored for that name, so the token never has to
 * travel to the browser and back.
 */
export function parseHeaders(text, existing = {}) {
  const out = {};
  for (const raw of String(text || '').split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const colon = line.indexOf(':');
    if (colon < 1) throw new Error(`"${line.slice(0, 40)}" is not a header. Write it as Name: value`);
    const name = line.slice(0, colon).trim();
    const value = line.slice(colon + 1).trim();
    if (!HEADER_NAME.test(name)) throw new Error(`"${name}" is not a usable header name`);
    if (value === SAVED) {
      const kept = Object.entries(existing).find(([k]) => k.toLowerCase() === name.toLowerCase());
      if (kept) out[kept[0]] = kept[1];
      continue;
    }
    out[name] = value;
  }
  return out;
}

/** The collector settings to store, from what the browser sent. */
export function cleanOtlp(next, existing = DEFAULT_OTLP) {
  const endpoint = String(next?.endpoint || '').trim();
  if (endpoint) tracesUrl(endpoint);
  return { endpoint, headers: parseHeaders(next?.headers, existing.headers || {}), auto: !!next?.auto && !!endpoint };
}

/** What the browser may see: header names, never their values. */
export function publicOtlp(otlp = DEFAULT_OTLP) {
  return {
    endpoint: otlp.endpoint || '',
    headers: Object.keys(otlp.headers || {}).map((name) => `${name}: ${SAVED}`).join('\n'),
    auto: !!otlp.auto,
  };
}

/** POSTs an OTLP/JSON request. Resolves to a short description; throws with the collector's own words. */
export async function sendTraces(otlp, payload, fetchImpl = fetch) {
  if (!otlp?.endpoint) throw new Error('No collector is set. Add one under Run settings.');
  const url = tracesUrl(otlp.endpoint);
  let res;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(otlp.headers || {}) },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (err) {
    if (err.name === 'TimeoutError') throw new Error('The collector did not answer within 10 seconds.');
    const code = err.cause?.code ? ` (${err.cause.code})` : '';
    throw new Error(`Could not reach the collector at ${url}${code}.`);
  }
  const text = await res.text().catch(() => '');
  if (!res.ok) throw new Error(`The collector answered ${res.status}${text ? `: ${text.slice(0, 300)}` : ''}`);
  let rejected = 0;
  try {
    rejected = Number(JSON.parse(text)?.partialSuccess?.rejectedSpans || 0);
  } catch {
    /* an empty or non-JSON body is a plain success */
  }
  if (rejected) throw new Error(`The collector rejected ${rejected} ${rejected === 1 ? 'span' : 'spans'}`);
  const spans = (payload?.resourceSpans || []).reduce(
    (n, r) => n + (r.scopeSpans || []).reduce((m, s) => m + (s.spans || []).length, 0),
    0,
  );
  return { spans };
}
