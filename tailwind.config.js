/** @type {import('tailwindcss').Config} */
// Colours are CSS variables (src/index.css), so the whole site follows the
// visitor's light or dark setting without a dark: class on every element.
const v = (name) => `rgb(var(--${name}) / <alpha-value>)`

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: v('bg'),
        bg2: v('bg2'),
        surface: v('surface'),
        ink: v('ink'),
        ink2: v('ink2'),
        muted: v('muted'),
        line: v('line'),
        accent: v('accent'),
        // the violet under white text (src/index.css: .btn-primary and .bg-accent.text-white use it too)
        accentFill: v('accent-fill'),
        accentHover: v('accent-hover'),
        accentSoft: v('accent-soft'),
        accentText: v('accent-text'),
        accent2: '#6f2a85',
        // panels that stay dark in both themes (terminal, code, the measurements banner)
        dark: '#18191e',
        dark2: '#2b2d35',
        darkline: '#2f313a',
        ok: v('ok'),
        warn: v('warn'),
        warnText: v('warn-text'),
        warnSoft: v('warn-soft'),
        danger: v('danger'),
        dangerSoft: v('danger-soft'),
        dangerLine: v('danger-line'),
        success: v('success'),
        successSoft: v('success-soft'),
        successLine: v('success-line'),
        // measurements (from Watchtower)
        good: v('good'),
        bad: v('bad'),
        goodText: v('good-text'),
        badText: v('bad-text'),
        empty: v('empty'),
      },
      // one family per role, each with its size-matched fallback (src/index.css);
      // display and body stay as aliases while components move to the t-* roles
      fontFamily: {
        sans: ['Geist', '"Geist Fallback"', 'system-ui', 'sans-serif'],
        display: ['Geist', '"Geist Fallback"', 'system-ui', 'sans-serif'],
        body: ['Geist', '"Geist Fallback"', 'system-ui', 'sans-serif'],
        mono: ['"Geist Mono"', '"Geist Mono Fallback"', 'ui-monospace', 'monospace'],
      },
      maxWidth: { shell: '1120px', frame: '1320px', prose: '640px' },
      transitionTimingFunction: { smooth: 'cubic-bezier(0.16,1,0.3,1)' },
      boxShadow: {
        card: '0 1px 2px rgb(0 0 0 / 0.04), 0 1px 1px rgb(0 0 0 / 0.02)',
        pop: '0 12px 32px -8px rgb(0 0 0 / 0.18), 0 2px 6px rgb(0 0 0 / 0.06)',
      },
    },
  },
  plugins: [],
}
