// Keys and sign-ins for the setup export, sealed with a passphrase.
//
// The browser never holds a secret, so it cannot put one in the export itself. Instead the
// backend gathers them (sign-ins, secret env vars and headers, the collector's headers), seals
// them with a key derived from the passphrase, and hands the browser only the sealed blob to
// write into the file. Importing goes the other way: the blob comes back with the passphrase and
// is opened here. The plaintext never leaves this process.
import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto';
import { isSecretName } from './secrets.mjs';

const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export const MIN_PASSPHRASE = 8;

const deriveKey = (passphrase, salt, params) =>
  new Promise((resolve, reject) =>
    scrypt(String(passphrase).normalize('NFKC'), salt, 32, params, (err, key) => (err ? reject(err) : resolve(key))),
  );

function secretsOf(map) {
  const out = {};
  for (const [k, v] of Object.entries(map || {})) if (isSecretName(k) && typeof v === 'string' && v.trim()) out[k] = v;
  return Object.keys(out).length ? out : null;
}

/** Everything secret in the state, keyed by server name. */
export function collectSecrets(state) {
  const servers = {};
  for (const s of state.servers || []) {
    const env = secretsOf(s.config?.env);
    const headers = secretsOf(s.config?.headers);
    if (!env && !headers && !s.auth) continue;
    servers[s.name] = {
      ...(s.config?.url ? { url: s.config.url } : {}),
      ...(env ? { env } : {}),
      ...(headers ? { headers } : {}),
      ...(s.auth ? { auth: s.auth } : {}),
    };
  }
  const otlp = state.otlp?.endpoint && Object.keys(state.otlp.headers || {}).length ? { ...state.otlp } : null;
  return { servers, ...(otlp ? { otlp } : {}) };
}

/** A short count of what a payload holds, safe to show. */
export function countSecrets(payload) {
  const list = Object.values(payload.servers || {});
  return {
    servers: list.length,
    signIns: list.filter((s) => s.auth).length,
    collector: !!payload.otlp,
  };
}

export async function seal(payload, passphrase) {
  if (String(passphrase || '').length < MIN_PASSPHRASE) throw new Error(`Use a passphrase of at least ${MIN_PASSPHRASE} characters.`);
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = await deriveKey(passphrase, salt, SCRYPT);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
  return {
    v: 1,
    kdf: 'scrypt',
    N: SCRYPT.N,
    r: SCRYPT.r,
    p: SCRYPT.p,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'),
  };
}

export async function open(sealed, passphrase) {
  if (!sealed || sealed.v !== 1 || sealed.kdf !== 'scrypt') throw new Error('The keys in that file are in a format this Ostler does not know.');
  const N = Number(sealed.N);
  const r = Number(sealed.r);
  const p = Number(sealed.p);
  // The cost comes from the file: keep it within reason so a crafted file cannot stall the backend.
  if (!(N >= 2 ** 14 && N <= 2 ** 20 && (N & (N - 1)) === 0 && r >= 1 && r <= 16 && p >= 1 && p <= 4)) {
    throw new Error('The keys in that file are sealed with settings Ostler will not use.');
  }
  const key = await deriveKey(passphrase, Buffer.from(sealed.salt, 'base64'), { N, r, p, maxmem: 256 * N * r + 1024 * 1024 });
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(sealed.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(sealed.tag, 'base64'));
    const text = Buffer.concat([decipher.update(Buffer.from(sealed.data, 'base64')), decipher.final()]).toString('utf8');
    const payload = JSON.parse(text);
    if (!payload || typeof payload.servers !== 'object') throw new Error('empty');
    return payload;
  } catch {
    throw new Error('That passphrase does not open the keys in this file.');
  }
}

const hostOf = (url) => {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
};

const keepStrings = (map) => Object.fromEntries(Object.entries(map || {}).filter(([, v]) => typeof v === 'string'));

/**
 * Puts opened secrets back on the servers with the same name. Same rules as editing a server:
 * headers only go to a server on the same host they were saved for, and a sign-in only to the
 * same URL, so a renamed or repointed server never receives another server's token.
 * Returns how many servers took something.
 */
export function applySecrets(state, payload) {
  let applied = 0;
  for (const s of state.servers || []) {
    const saved = payload.servers?.[s.name];
    if (!saved || !s.config) continue;
    let took = false;
    if (saved.env && s.config.command) {
      s.config.env = { ...(s.config.env || {}), ...keepStrings(saved.env) };
      took = true;
    }
    if (s.config.url && saved.url && hostOf(saved.url) === hostOf(s.config.url)) {
      if (saved.headers) {
        s.config.headers = { ...(s.config.headers || {}), ...keepStrings(saved.headers) };
        took = true;
      }
      if (saved.auth && typeof saved.auth === 'object' && saved.url === s.config.url) {
        s.auth = saved.auth;
        took = true;
      }
    }
    if (took) applied++;
  }
  const otlp = payload.otlp;
  if (otlp?.endpoint && (!state.otlp?.endpoint || state.otlp.endpoint === otlp.endpoint)) {
    state.otlp = { endpoint: String(otlp.endpoint), headers: keepStrings(otlp.headers), auto: state.otlp?.endpoint ? !!state.otlp.auto : !!otlp.auto };
  }
  return applied;
}
