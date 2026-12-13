// Secret values in a server's own config (env vars for local servers, headers for remote ones)
// stay in the backend. The browser sees them as "(saved)" and sends that back unchanged when it
// saves the list, and restoreConfig() puts the stored value back.

export const SAVED = '(saved)';

const SECRET_NAME = /(key|token|secret|passw(or)?d|pass$|auth|credential|cookie|session|bearer|pat$|private)/i;

/** Whether an env var or header with this name probably holds a secret. */
export const isSecretName = (name) => SECRET_NAME.test(String(name || ''));

function maskMap(map) {
  if (!map || typeof map !== 'object') return map;
  const out = {};
  for (const [k, v] of Object.entries(map)) out[k] = isSecretName(k) && typeof v === 'string' && v.trim() ? SAVED : v;
  return out;
}

/** The config as the browser may see it. */
export function maskConfig(config) {
  if (!config || typeof config !== 'object') return config;
  const out = { ...config };
  if (config.env) out.env = maskMap(config.env);
  if (config.headers) out.headers = maskMap(config.headers);
  return out;
}

function restoreMap(next, old) {
  if (!next || typeof next !== 'object') return next;
  const out = {};
  for (const [k, v] of Object.entries(next)) {
    if (v !== SAVED) out[k] = v;
    else if (old && typeof old[k] === 'string') out[k] = old[k];
    // A "(saved)" with nothing stored behind it (a new server, an import) is dropped, not kept as text.
  }
  return out;
}

const hostOf = (url) => {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
};

/**
 * The config to store when the browser saves: "(saved)" values become the stored ones again.
 * Headers only come back while the URL points at the same host, so editing a server's URL to
 * somewhere else never sends the old server's token there.
 */
export function restoreConfig(next, old) {
  if (!next || typeof next !== 'object') return next;
  const out = { ...next };
  if (next.env) out.env = restoreMap(next.env, old?.env);
  if (next.headers) {
    const sameHost = !!old?.url && hostOf(old.url) === hostOf(next.url);
    out.headers = restoreMap(next.headers, sameHost ? old.headers : null);
  }
  return out;
}
