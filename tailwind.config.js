/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"IBM Plex Sans"', 'system-ui', 'sans-serif'],
        mono: ['"IBM Plex Mono"', 'ui-monospace', 'monospace'],
      },
      colors: {
        base: '#0a0f1e',
        surface: '#111833',
        raised: '#182042',
        line: '#252f55',
        ink: { DEFAULT: '#e7ebf8', muted: '#8f99bb', faint: '#5d6788' },
        accent: { DEFAULT: '#6d73f5', soft: '#2a2f6e', blue: '#4b8df8' },
        ok: '#34d399',
        warn: '#f5b041',
        bad: '#f06a6a',
      },
    },
  },
  plugins: [],
};
