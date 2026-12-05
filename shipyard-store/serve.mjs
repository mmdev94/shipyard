// Shipyard Store — serves a static site with the store next to it, so a site
// that had no server can keep data on ms.computer:
//
//   node shipyard-store/serve.mjs
//
// It serves ./public (or $STORE_PUBLIC) the way ms.computer's static hosting
// does, and the store at /_store. store.config.json names the app and its
// collections; "singlePage": true serves index.html for the app's own paths.

import { createReadStream, existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pipeline } from 'node:stream'
import { gzipSync } from 'node:zlib'
import { createStore, readConfig } from './server.mjs'

export { readConfig }

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json', '.map': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.xml': 'application/xml', '.pdf': 'application/pdf', '.wasm': 'application/wasm', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg',
}

/**
 * singlePage: the site routes in the browser (/showcase, /site/x…), so a page
 * that isn't a file is index.html, with 200. Only for a browser asking for a
 * page: a missing script or image is still a 404.
 */
export function staticSite(dir, { singlePage = false } = {}) {
  const root = realpathSync(dir)
  // Text is sent compressed, and each file is compressed once.
  const zipped = new Map()
  let zippedBytes = 0
  const zip = (f, etag) => {
    const key = `${f.path} ${etag}`
    if (!zipped.has(key)) {
      const gz = gzipSync(readFileSync(f.path))
      if (zippedBytes + gz.length > 32 * 1024 * 1024) return null
      zippedBytes += gz.length
      zipped.set(key, gz)
    }
    return zipped.get(key)
  }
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
    const pathname = String(req.url).split('?', 1)[0]
    const page = singlePage && /\btext\/html\b/.test(req.headers.accept ?? '') && !pathname.startsWith('/.')
    const hit = find(pathname) ?? (page ? file(join(root, 'index.html')) : null)
    const f = hit ?? file(join(root, '404.html'))
    if (!f) return void res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found')
    const etag = `"${f.st.size.toString(16)}-${Math.floor(f.st.mtimeMs).toString(16)}"`
    const head = { 'content-type': TYPES[extname(f.path).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'no-cache', etag, 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin', vary: 'accept-encoding' }
    if (hit && req.headers['if-none-match'] === etag) return void res.writeHead(304, head).end()
    const text = /^(text\/|application\/(json|xml|manifest)|image\/svg)/.test(head['content-type'])
    if (text && f.st.size > 1024 && f.st.size < 8 * 1024 * 1024 && !req.headers.range && /\bgzip\b/.test(req.headers['accept-encoding'] ?? '')) {
      const gz = zip(f, etag)
      if (gz) {
        res.writeHead(hit ? 200 : 404, { ...head, 'content-encoding': 'gzip', 'content-length': gz.length })
        return void res.end(req.method === 'HEAD' ? undefined : gz)
      }
    }
    // One range, as browsers ask for when seeking in media.
    const range = hit && /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '')
    let from = 0
    let to = f.st.size - 1
    if (range && (range[1] || range[2])) {
      from = range[1] ? Number(range[1]) : Math.max(0, f.st.size - Number(range[2]))
      to = range[1] && range[2] ? Math.min(Number(range[2]), to) : to
      if (from > to) return void res.writeHead(416, { 'content-range': `bytes */${f.st.size}` }).end()
      head['content-range'] = `bytes ${from}-${to}/${f.st.size}`
    }
    res.writeHead(head['content-range'] ? 206 : hit ? 200 : 404, { ...head, 'accept-ranges': 'bytes', 'content-length': to - from + 1 })
    if (req.method === 'HEAD' || to < from) return void res.end()
    // pipeline, not pipe: it closes the file when the visitor leaves early.
    pipeline(createReadStream(f.path, { start: from, end: to }), res, (e) => {
      if (e && e.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error(e.message)
    })
  }
}

/** Whether this file was started itself, rather than imported. */
function main() {
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (main()) {
  const dir = process.env.STORE_PUBLIC ?? 'public'
  if (!existsSync(join(dir, 'index.html'))) {
    console.error(`Shipyard Store: ${dir}/index.html isn’t there. Put the site in ./${dir}.`)
    process.exit(1)
  }
  const config = readConfig()
  const store = createStore(config)
  const site = staticSite(dir, { singlePage: config.singlePage })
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
