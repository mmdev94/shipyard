// Shipyard Store — the server half. Plain Node, no dependencies.
//
//   import { createStore } from './store/server.mjs'
//   const store = createStore({ app: 'guestbook', collections: { notes: { mode: 'own' } } })
//   http.createServer(async (req, res) => { if (await store.handle(req, res)) return; … })
//
// Each replica holds its own copy in memory. Nothing here talks to another
// replica (ms.computer gives no way to): the browsers do, by writing to every
// replica and by putting back what one is missing. See core.mjs for the rules.

import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BUCKETS, LIMITS, NAME, VERSION, badShape, bucketOf, hexDigest, idOf, mayWrite, newDigest, toggle, verify, wins } from './core.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const CLIENT_FILES = new Set(['client.mjs', 'core.mjs'])

export function createStore(config) {
  const {
    app,
    collections,
    admins = [],
    base = '/_store',
    snapshot = join(process.cwd(), 'store-snapshot.json'),
    maxBytes = 32 * 1024 * 1024,
    perIpPerMinute = 600,
    burst = 2000,
    holdMs = 10_000,
    maxWaiters = 400,
    pageBytes = 256 * 1024,
    clock = Date.now,
  } = config
  if (!NAME.test(app ?? '')) throw new Error('Shipyard Store: app must be a lowercase name like "guestbook"')
  for (const [name, c] of Object.entries(collections ?? {})) {
    if (!NAME.test(name)) throw new Error(`Shipyard Store: bad collection name "${name}"`)
    if (c.mode !== 'own' && c.mode !== 'shared') throw new Error(`Shipyard Store: collection "${name}" needs mode "own" or "shared"`)
  }
  if (!collections || !Object.keys(collections).length) throw new Error('Shipyard Store: name at least one collection')

  const replica = randomBytes(6).toString('hex')
  const started = clock()
  /** collection → id → { e, seq, size } */
  const data = new Map(Object.keys(collections).map((c) => [c, new Map()]))
  /** collection → its digest, kept up to date as entries change. */
  const prints = new Map(Object.keys(collections).map((c) => [c, newDigest()]))
  /** seq → [collection, id], in order; stale slots are skipped when read. */
  let log = []
  let seq = 0
  let bytes = 0
  let fromSnapshot = 0
  const waiters = new Set()

  const sizeOf = (e) => JSON.stringify(e).length + 64

  /** Merges one already-checked entry. Returns whether it changed anything. */
  function merge(e) {
    const map = data.get(e.c)
    const id = idOf(collections[e.c].mode, e)
    const had = map.get(id)
    if (had && !wins(e, had.e)) return false
    if (had) toggle(prints.get(e.c), id, had.e)
    toggle(prints.get(e.c), id, e)
    const size = sizeOf(e)
    bytes += size - (had?.size ?? 0)
    map.set(id, { e, seq: ++seq, size })
    log.push([seq, e.c, id])
    if (log.length > 1024 && log.length > 2 * count()) log = log.filter(([s, c, i]) => data.get(c).get(i)?.seq === s)
    return true
  }
  const count = () => [...data.values()].reduce((n, m) => n + m.size, 0)

  function loadSnapshot() {
    if (!snapshot || !existsSync(snapshot)) return
    try {
      const snap = JSON.parse(readFileSync(snapshot, 'utf8'))
      if (snap.app !== app || !Array.isArray(snap.entries)) return
      // The signatures were checked when the snapshot was taken (snapshot.mjs).
      for (const e of snap.entries) {
        if (!collections[e?.c] || badShape(e, clock()) || !mayWrite(collections[e.c].mode, e, admins)) continue
        if (merge(e)) fromSnapshot++
      }
    } catch (err) {
      console.error('Shipyard Store: could not read the snapshot:', err.message)
    }
  }
  loadSnapshot()

  // ── rate limit: a token bucket per address, best effort and per replica ────
  const buckets = new Map()
  function take(ip, n) {
    const now = clock()
    let b = buckets.get(ip)
    if (!b) {
      if (buckets.size > 10_000) buckets.clear()
      buckets.set(ip, (b = { left: burst, at: now }))
    }
    b.left = Math.min(burst, b.left + ((now - b.at) / 60_000) * perIpPerMinute)
    b.at = now
    if (b.left < n) return false
    b.left -= n
    return true
  }
  const ipOf = (req) =>
    String(req.headers['cf-connecting-ip'] ?? req.headers['x-real-ip'] ?? String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() ?? '') || req.socket?.remoteAddress || '?'

  // ── the requests ───────────────────────────────────────────────────────────
  function send(res, status, body) {
    if (res.writableEnded || res.destroyed) return
    const s = JSON.stringify({ id: replica, now: clock(), ...body })
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
    res.end(s)
  }

  /** The caller's place on this replica: cur=replicaA:12,replicaB:9. */
  function cursor(url) {
    for (const part of (url.searchParams.get('cur') ?? '').split(',').slice(0, 64)) {
      const [id, n] = part.split(':')
      if (id === replica) return Math.min(Math.max(Number(n) || 0, 0), seq)
    }
    return 0
  }
  function wanted(url) {
    const c = url.searchParams.get('c')
    return c ? new Set(c.split(',').filter((x) => data.has(x))) : new Set(data.keys())
  }

  function page(since, want) {
    // log is in seq order, so find the first newer one by halving.
    let lo = 0
    let hi = log.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (log[mid][0] <= since) lo = mid + 1
      else hi = mid
    }
    const entries = []
    let size = 0
    let at = since
    for (let i = lo; i < log.length; i++) {
      const [s, c, id] = log[i]
      const cell = data.get(c).get(id)
      if (cell.seq === s && want.has(c)) {
        if (size + cell.size > pageBytes && entries.length) return { seq: at, entries, more: true }
        entries.push(cell.e)
        size += cell.size
      }
      at = s
    }
    return { seq, entries, more: false }
  }

  function wake() {
    for (const w of [...waiters]) w()
  }

  function wait(req, res, url) {
    const since = cursor(url)
    const want = wanted(url)
    const now = page(since, want)
    if (now.entries.length) return send(res, 200, now)
    if (waiters.size >= maxWaiters) return send(res, 200, { ...now, busy: true })
    const done = () => {
      clearTimeout(timer)
      waiters.delete(check)
      res.off?.('close', done)
    }
    const check = () => {
      const p = page(since, want)
      if (!p.entries.length) return
      done()
      send(res, 200, p)
    }
    const timer = setTimeout(() => {
      done()
      send(res, 200, page(since, want))
    }, holdMs)
    waiters.add(check)
    res.on?.('close', done)
  }

  function readBody(req) {
    return new Promise((ok, no) => {
      const parts = []
      let n = 0
      req.on('data', (d) => {
        n += d.length
        if (n > LIMITS.pushBytes) {
          no(Object.assign(new Error('too large'), { status: 413 }))
          req.destroy?.()
        } else parts.push(d)
      })
      req.on('end', () => ok(Buffer.concat(parts).toString('utf8')))
      req.on('error', no)
      req.on('aborted', () => no(new Error('aborted')))
    })
  }

  async function push(req, res) {
    let body
    try {
      body = JSON.parse(await readBody(req))
    } catch (e) {
      return send(res, e.status ?? 400, { error: e.status ? `send at most ${LIMITS.pushBytes} bytes at a time` : 'not JSON' })
    }
    const list = body?.entries
    if (!Array.isArray(list) || list.length > 500) return send(res, 400, { error: 'entries must be a list of at most 500' })
    const ip = ipOf(req)
    if (!take(ip, 1)) return send(res, 429, { error: 'too many writes from your address; try again in a minute' })
    const refused = []
    let changed = 0
    for (let i = 0; i < list.length; i++) {
      const raw = list[i]
      const no = (why, retry = false) => refused.push({ i, why, ...(retry && { retry }) })
      const bad = badShape(raw, clock())
      if (bad) {
        no(bad, bad === 'dated in the future')
        continue
      }
      // Only the known fields are kept, so nothing rides along unsigned.
      const e = { c: raw.c, k: raw.k, v: raw.v ?? null, t: raw.t, by: raw.by, sig: raw.sig, ...(raw.o !== undefined && { o: raw.o }), ...(raw.m && { m: true }) }
      const col = collections[e.c]
      if (!col) {
        no('no such collection')
        continue
      }
      if (!mayWrite(col.mode, e, admins)) {
        no('not allowed')
        continue
      }
      const id = idOf(col.mode, e)
      const had = data.get(e.c).get(id)
      if (had && !wins(e, had.e)) continue // already have this one, or a newer one
      if (bytes + sizeOf(e) - (had?.size ?? 0) > maxBytes) {
        no('the store is full', true)
        continue
      }
      // Only new entries count against the limit: putting back what another
      // replica lost, or sending one twice, is how this is meant to work.
      if (!take(ip, 1)) {
        no('too many writes from your address; try again in a minute', true)
        continue
      }
      if (!(await verify(app, e))) {
        no('the signature doesn’t match')
        continue
      }
      if (merge(e)) changed++
    }
    if (changed) wake()
    send(res, 200, { seq, changed, refused })
  }

  /** Which buckets differ from the caller's digest, and what this replica has in them. */
  function compare(url) {
    const c = url.searchParams.get('c')
    const theirs = url.searchParams.get('d') ?? ''
    if (!data.has(c) || theirs.length !== BUCKETS * 16) return null
    const off = hexDigest(prints.get(c)).map((x, i) => (x === theirs.slice(i * 16, i * 16 + 16) ? -1 : i)).filter((i) => i >= 0)
    const want = new Set(off)
    const have = {}
    if (off.length) for (const [id, { e }] of data.get(c)) if (want.has(bucketOf(id))) have[id] = [e.t, e.sig.slice(0, 16), e.m ? 1 : 0]
    return { off, have }
  }

  /** Everything, in id order, so any replica can serve the next page. */
  function exportPage(url) {
    const after = url.searchParams.get('after') ?? ''
    const all = []
    for (const [c, map] of data) for (const [id, cell] of map) if (`${c}/${id}` > after) all.push([`${c}/${id}`, cell])
    all.sort((a, b) => (a[0] < b[0] ? -1 : 1))
    const entries = []
    let size = 0
    let last = after
    for (const [key, cell] of all) {
      if (size + cell.size > 2 * 1024 * 1024 && entries.length) return { entries, next: last }
      entries.push(cell.e)
      size += cell.size
      last = key
    }
    return { entries, next: null }
  }

  const info = () => ({
    v: VERSION,
    app,
    upMs: clock() - started,
    seq,
    bytes,
    maxBytes,
    waiting: waiters.size,
    fromSnapshot,
    collections: Object.fromEntries([...data].map(([c, m]) => [c, { mode: collections[c].mode, entries: m.size }])),
  })

  async function handle(req, res) {
    const url = new URL(req.url, 'http://store')
    if (url.pathname !== base && !url.pathname.startsWith(base + '/')) return false
    const what = url.pathname.slice(base.length + 1)
    try {
      if (req.method === 'POST' && what === 'push') await push(req, res)
      else if (req.method !== 'GET') send(res, 405, { error: 'use GET, or POST to push' })
      else if (CLIENT_FILES.has(what)) {
        res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'public, max-age=300' })
        res.end(readFileSync(join(HERE, what)))
      } else if (what === 'info') send(res, 200, info())
      else if (what === 'pull') send(res, 200, page(cursor(url), wanted(url)))
      else if (what === 'wait') wait(req, res, url)
      else if (what === 'compare') {
        const r = compare(url)
        if (r) send(res, 200, r)
        else send(res, 400, { error: 'needs a collection and a digest' })
      } else if (what === 'export') send(res, 200, { app, ...exportPage(url) })
      else send(res, 404, { error: 'nothing here' })
    } catch (err) {
      console.error('Shipyard Store:', err)
      if (!res.headersSent) send(res, 500, { error: 'the store failed to answer' })
    }
    return true
  }

  return { handle, info, replica, merge, data }
}
