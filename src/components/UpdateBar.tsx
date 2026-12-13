import { useEffect, useState } from 'react';
import { Xmark } from 'iconoir-react';

const REPO = 'justynroberts/ostler';
const DISMISSED_KEY = 'ostler.update.dismissed';
const DAY = 24 * 60 * 60 * 1000;

interface Found {
  version: string;
  notes: string;
  download: string;
}

/** True when a is a later x.y.z than b. */
export function newer(a: string, b: string): boolean {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
}

/**
 * Checks GitHub for a newer release at start and once a day, and offers it in a slim bar.
 * It never downloads or installs anything by itself.
 */
export function UpdateBar({ arch }: { arch?: string }) {
  const [found, setFound] = useState<Found | null>(null);

  useEffect(() => {
    let live = true;
    const check = () => {
      fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } })
        .then((r) => (r.ok ? r.json() : null))
        .then((rel) => {
          if (!live || !rel?.tag_name) return;
          const version = String(rel.tag_name).replace(/^v/, '');
          if (!newer(version, __OSTLER_VERSION__)) return;
          if (localStorage.getItem(DISMISSED_KEY) === version) return;
          const assets: { name: string; browser_download_url: string }[] = rel.assets || [];
          const mine = assets.find((a) => a.name.endsWith(`-${arch === 'x64' ? 'x64' : 'arm64'}.dmg`)) || assets.find((a) => a.name.endsWith('.dmg'));
          setFound({ version, notes: rel.html_url, download: mine?.browser_download_url || rel.html_url });
        })
        .catch(() => {});
    };
    // Shortly after start, so it never competes with loading the app, then once a day.
    const first = setTimeout(check, 1500);
    const daily = setInterval(check, DAY);
    return () => {
      live = false;
      clearTimeout(first);
      clearInterval(daily);
    };
  }, [arch]);

  if (!found) return null;
  return (
    <div role="status" className="flex h-9 shrink-0 items-center gap-3 border-b border-line bg-accent-soft px-4 text-sm md:px-6">
      <span className="min-w-0 flex-1 truncate">
        Ostler <span className="font-mono">{found.version}</span> is out. You have <span className="font-mono">{__OSTLER_VERSION__}</span>.
      </span>
      <a className="font-medium text-accent underline underline-offset-2" href={found.download} target="_blank" rel="noopener">
        Download
      </a>
      <a className="text-muted underline underline-offset-2 hover:text-text" href={found.notes} target="_blank" rel="noopener">
        What’s new
      </a>
      <button
        className="icon-btn h-7 w-7"
        aria-label={`Hide until the next version after ${found.version}`}
        title="Not now"
        onClick={() => {
          try {
            localStorage.setItem(DISMISSED_KEY, found.version);
          } catch {
            /* private mode */
          }
          setFound(null);
        }}
      >
        <Xmark width={16} height={16} strokeWidth={1.8} aria-hidden />
      </button>
    </div>
  );
}
