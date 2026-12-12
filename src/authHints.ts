/** How a remote server expects an API key, for the few hosts where Ostler knows. Everything else gets Bearer. */
export type KeyFormat = 'bearer' | 'token' | 'raw';

export interface KeyHint {
  format: KeyFormat;
  /** Header name for the raw format. */
  header?: string;
  /** One line on where the key comes from. */
  where?: string;
}

const HINTS: { host: RegExp; hint: KeyHint }[] = [
  {
    host: /(^|\.)pagerduty\.com$/,
    hint: { format: 'token', where: 'In PagerDuty: Integrations, then API Access Keys, or a user API token from your profile.' },
  },
  {
    host: /(^|\.)githubcopilot\.com$|(^|\.)github\.com$/,
    hint: { format: 'bearer', where: 'A GitHub personal access token, from Settings, then Developer settings.' },
  },
];

export function keyHint(url: string): KeyHint {
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    /* not a URL: fall back to the default */
  }
  return HINTS.find((h) => h.host.test(host))?.hint || { format: 'bearer' };
}

/** The header name and value Ostler will send for a key in a given format. */
export function keyHeader(format: KeyFormat, key: string, rawHeader: string): { header: string; value: string } {
  const k = key.trim();
  if (format === 'token') return { header: 'Authorization', value: /^token\s/i.test(k) ? k : `Token token=${k}` };
  if (format === 'raw') return { header: rawHeader.trim() || 'X-API-Key', value: k };
  return { header: 'Authorization', value: /^bearer\s/i.test(k) ? k : `Bearer ${k}` };
}
