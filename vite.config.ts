import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

// The page may hold a visitor's GitHub token in memory. This policy is the
// limit on where it can go: scripts only from this site, and network calls
// only to GitHub (API, raw files, Actions logs) and ms.computer sites.
// Anyone can read it in the page source or dev tools.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  // Geist is served from /fonts, not a font service
  "font-src 'self'",
  "img-src 'self' data: https://github.com https://*.githubusercontent.com https://*.ms.computer",
  // *.ms.computer, *.github.io: the proof page's "test from your browser" times requests to the sites (and the GitHub Pages copy) themselves
  "connect-src 'self' https://api.github.com https://raw.githubusercontent.com https://*.blob.core.windows.net https://*.ms.computer https://*.github.io",
  // live thumbnails on the showcase (sandboxed, cross-origin)
  "frame-src 'self' https://*.ms.computer",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join('; ')

const csp = (): Plugin => ({
  name: 'shipyard-csp',
  apply: 'build',
  transformIndexHtml: (html) => html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
})

// GitHub Actions sets GITHUB_SHA and GITHUB_REPOSITORY, so a site built by its
// own workflow can show exactly which commit is live.
export default defineConfig({
  plugins: [react(), csp()],
  define: {
    __COMMIT__: JSON.stringify((process.env.GITHUB_SHA ?? '').slice(0, 7) || 'local'),
    __BUILT_AT__: JSON.stringify(new Date().toISOString()),
    __REPO__: JSON.stringify(process.env.GITHUB_REPOSITORY ?? 'mmdev94/shipyard'),
    // "v2" when built from the v2 branch (the preview site); "" for production
    __CHANNEL__: JSON.stringify(process.env.SHIPYARD_CHANNEL ?? (process.env.GITHUB_REF_NAME === 'v2' ? 'v2' : '')),
  },
})
