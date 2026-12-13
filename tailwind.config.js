/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: 'var(--color-bg)',
        surface: 'var(--color-surface)',
        strong: 'var(--color-surface-strong)',
        sunken: 'var(--color-sunken)',
        rail: 'var(--color-rail)',
        hover: 'var(--color-hover)',
        faint: 'var(--color-faint)',
        'line-strong': 'var(--color-line-strong)',
        'accent-soft': 'var(--color-accent-soft)',
        text: 'var(--color-text)',
        muted: 'var(--color-muted)',
        line: 'var(--color-line)',
        accent: 'var(--color-accent)',
        'accent-text': 'var(--color-accent-text)',
        danger: 'var(--color-danger)',
        warn: 'var(--color-warn)',
      },
      fontFamily: {
        sans: ['"Hanken Grotesk Variable"', '"Helvetica Neue"', 'sans-serif'],
        mono: ['"Commit Mono"', 'ui-monospace', 'Menlo', 'monospace'],
      },
      borderRadius: {
        panel: 'var(--radius-panel)',
        control: 'var(--radius-control)',
        chip: 'var(--radius-chip)',
      },
      fontSize: {
        xs: ['0.75rem', '1.1rem'],
        sm: ['0.8125rem', '1.25rem'],
        base: ['0.9375rem', '1.5rem'],
        lg: ['1.0625rem', '1.5rem'],
      },
    },
  },
  plugins: [],
};
