// Shipyard Store — serves a static site with the store next to it, so a site
// that had no server can keep data on ms.computer:
//
//   node shipyard-store/serve.mjs
//
// It serves ./public (or $STORE_PUBLIC) the way ms.computer's static hosting
// does, and the store at /_store. store.config.json names the app and its
// collections.

import { createReadStream, existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, sep } from 'node:path'
import { createStore } from './server.mjs'

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json', '.map': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.xml': 'application/xml', '.pdf': 'application/pdf', '.wasm': 'application/wasm', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg',
}

export function staticSite(dir) {
  const root = realpathSync(dir)
  const file = (p) => {
    try {
      const real = realpathSync(p)
      const st = statSync(real)
      return st.isFile() && (real === root || real.startsWith(root + sep)) ? { path: real, st } : null
    } catch {
      return null
    }
  }
  /** /about → about, about/index.html or about.html; dotfiles are never served. */
  const find = (pathname) => {
    let p
    try {
      p = decodeURIComponent(pathname)
    } catch {
      return null
    }
    if (p.includes('\0') || p.split('/').some((s) => s.startsWith('.') && s !== '.well-known')) return null
    const base = join(root, p)
    if (!p.endsWith('/')) return file(base) ?? file(join(base, 'index.html')) ?? file(base + '.html')
    return file(join(base, 'index.html'))
  }
  return (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return void res.writeHead(405).end()
    const pathname = new URL(req.url, 'http://x').pathname
    const hit = find(pathname)
    const f = hit ?? file(join(root, '404.html'))
    if (!f) return void res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found')
    const etag = `"${f.st.size.toString(16)}-${Math.floor(f.st.mtimeMs).toString(16)}"`
    const head = { 'content-type': TYPES[extname(f.path).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'no-cache', etag, 'x-content-type-options': 'nosniff' }
    if (hit && req.headers['if-none-match'] === etag) return void res.writeHead(304, head).end()
    res.writeHead(hit ? 200 : 404, { ...head, 'content-length': f.st.size })
    if (req.method === 'HEAD') return void res.end()
    createReadStream(f.path)
      .on('error', (e) => {
        console.error(e.message)
        res.destroy()
      })
      .pipe(res)
  }
}

export function readConfig(path = join(process.cwd(), 'store.config.json')) {
  const raw = JSON.parse(readFileSync(path, 'utf8'))
  const collections = Object.fromEntries(Object.entries(raw.collections ?? {}).map(([c, m]) => [c, typeof m === 'string' ? { mode: m } : m]))
  return { app: raw.app, collections, admins: raw.admins ?? [] }
}

if (process.argv[1] && import.meta.url === new URL('file://' + realpathSync(process.argv[1])).href) {
  const dir = process.env.STORE_PUBLIC ?? 'public'
  if (!existsSync(join(dir, 'index.html'))) {
    console.error(`Shipyard Store: ${dir}/index.html isn’t there. Put the site in ./${dir}.`)
    process.exit(1)
  }
  const store = createStore(readConfig())
  const site = staticSite(dir)
  const server = createServer(async (req, res) => {
    try {
      if (!(await store.handle(req, res))) site(req, res)
    } catch (e) {
      console.error(e)
      if (!res.headersSent) res.writeHead(500).end()
    }
  })
  // ms.computer's health check closes its sending side right after the request.
  // Node would then drop any answer that isn't written at once, files included.
  server.httpAllowHalfOpen = true
  const port = Number(process.env.PORT ?? 3000)
  server.listen(port, '0.0.0.0', () => console.log(`Serving ${dir} with the store (replica ${store.replica}) on ${port}`))
}
