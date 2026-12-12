import { useEffect, useState } from 'react';

type Theme = 'auto' | 'light' | 'dark';
const OPTIONS: { value: Theme; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

function apply(theme: Theme) {
  const dark = theme === 'dark' || (theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
}

export function ThemeSwitch() {
  const [theme, setTheme] = useState<Theme>(() => {
    try {
      return (localStorage.getItem('ostler.theme') as Theme) || 'light';
    } catch {
      return 'light';
    }
  });

  useEffect(() => {
    apply(theme);
    try {
      localStorage.setItem('ostler.theme', theme);
    } catch {
      /* private mode: the choice lasts for this visit only */
    }
    if (theme !== 'auto') return;
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => apply('auto');
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [theme]);

  return (
    <div role="radiogroup" aria-label="Appearance" className="inline-flex rounded-control border border-line bg-sunken p-0.5">
      {OPTIONS.map((o) => (
        <button
          key={o.value}
          role="radio"
          aria-checked={theme === o.value}
          onClick={() => setTheme(o.value)}
          className={`min-h-[28px] rounded-[8px] px-2.5 text-xs font-medium ${
            theme === o.value ? 'bg-strong text-text' : 'text-muted'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
