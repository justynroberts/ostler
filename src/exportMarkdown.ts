import type { Item } from './types';

const fence = (text: string, lang = '') => {
  // A fence longer than any run of backticks inside, so tool output cannot close it early.
  const longest = Math.max(2, ...(text.match(/`+/g) || []).map((m) => m.length));
  const f = '`'.repeat(longest + 1);
  return `${f}${lang}\n${text}\n${f}`;
};

const pretty = (value: unknown) => {
  if (typeof value === 'string') {
    try {
      return JSON.stringify(JSON.parse(value), null, 2);
    } catch {
      return value;
    }
  }
  return JSON.stringify(value, null, 2) ?? '';
};

const LIMIT = 4000;
const clip = (text: string) => (text.length > LIMIT ? `${text.slice(0, LIMIT)}\n… ${text.length - LIMIT} more characters` : text);

/** One session as Markdown: prompts, answers, tool calls folded into <details>, errors and run stats. */
export function sessionMarkdown(title: string, items: Item[], when = new Date()): string {
  const out: string[] = [`# ${title.trim()}`, '', `Exported from Ostler ${__OSTLER_VERSION__} on ${when.toISOString().slice(0, 16).replace('T', ' ')}.`];
  for (const item of items) {
    switch (item.kind) {
      case 'user':
        out.push('', item.added ? '## You (added while it was working)' : `## You, with ${item.servers.length ? item.servers.join(', ') : 'no MCP servers'}`, '', item.text);
        break;
      case 'assistant':
        out.push('', item.text);
        break;
      case 'tool': {
        const parts = item.name.startsWith('mcp__') ? item.name.split('__') : null;
        const label = parts ? `${parts[1]} / ${parts.slice(2).join('__')}` : item.name;
        const state = item.result === undefined ? 'no result' : item.isError ? 'failed' : 'done';
        out.push('', `<details><summary>Tool: ${label} (${state})</summary>`, '', 'Input', '', fence(clip(pretty(item.input)), 'json'));
        if (item.result !== undefined) out.push('', 'Result', '', fence(clip(pretty(item.result))));
        out.push('', '</details>');
        break;
      }
      case 'error':
        out.push('', `> **Error:** ${item.text.replace(/\n/g, '\n> ')}`);
        break;
      case 'meta': {
        const bits = [
          item.note,
          item.turns != null ? `${item.turns} ${item.turns === 1 ? 'turn' : 'turns'}` : '',
          item.ms != null ? `${(item.ms / 1000).toFixed(1)}s` : '',
          item.costUsd != null ? `$${item.costUsd.toFixed(4)}` : '',
        ].filter(Boolean);
        if (bits.length) out.push('', `_${bits.join(' · ')}_`);
        break;
      }
      case 'trace':
        break;
    }
  }
  return `${out.join('\n')}\n`;
}
