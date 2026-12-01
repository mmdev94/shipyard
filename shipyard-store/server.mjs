// Shipyard Store — the server half. Plain Node, no dependencies.
//
//   import { createStore, readConfig } from './shipyard-store/server.mjs'
//   const store = createStore(readConfig())
//   http.createServer(async (req, res) => { if (await store.handle(req, res)) return; … })
//
// Each replica holds its own copy in memory. Nothing here talks to another
// replica (ms.computer gives no way to): the browsers do, by writing to every
// replica and by putting back what one is missing. See core.mjs for the rules.

import { randomBytes, webcrypto } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BUCKETS, LIMITS, NAME, VERSION, badShape, bucketOf, clean, hexDigest, idOf, markOf, mayWrite, newDigest, partOf, toggle, verify, wins } from './core.mjs'

globalThis.crypto ??= webcrypto // Node 18

const HERE = dirname(fileURLToPath(import.meta.url))
const CLIENT_FILES = new Set(['client.mjs', 'core.mjs'])
const MB = 1024 * 1024

/** Reads store.config.json: { app, collections: { notes: "own" }, admins: [] }. */
export function readConfig(path = join(process.cwd(), 'store.config.json')) {
  const raw = JSON.parse(readFileSync(path, 'utf8'))
  const collections = Object.fromEntries(Object.entries(raw.collections ?? {}).map(([c, m]) => [c, typeof m === 'string' ? { mode: m } : m]))
  return { app: raw.app, collections, admins: raw.admins ?? [] }
}

export function createStore(config) {
  const {
    app,
    collections,
    admins = [],
    base = '/_store',
    snapshot = join(process.cwd(), 'store-snapshot.json'),
    maxBytes = 32 * MB,
    /** Kept free for removing things, so a full store can still be cleaned up. */
    reserve = 2 * MB,
    maxPerAuthor = 1 * MB,
    perIpPerMinute = 600,
    burst = 2000,
    bytesPerMinute = 2 * MB,
    byteBurst = 4 * MB,
    holdMs = 10_000,
    maxWaiters = 400,
    /** A stream is closed after this long; the reader opens another, maybe on another replica. */
    streamMs = 55_000,
    beatMs = 8_000,
    pageBytes = 256 * 1024,
    maxInFlight = 64 * MB,
    clock = Date.now,
  } = config
  if (!NAME.test(app ?? '')) throw new Error('Shipyard Store: app must be a lowercase name like "guestbook"')
  const modes = new Map()
  for (const [name, c] of Object.entries(collections ?? {})) {
    if (!NAME.test(name)) throw new Error(`Shipyard Store: bad collection name "${name}"`)
    if (c?.mode !== 'own' && c?.mode !== 'shared') throw new Error(`Shipyard Store: collection "${name}" needs mode "own" or "shared"`)
    modes.set(name, c.mode)
  }
  if (!modes.size) throw new Error('Shipyard Store: name at least one collection')

  const replica = randomBytes(6).toString('hex')
  const started = clock()
  /** collection → id → { e, seq, json, size } */
  const data = new Map([...modes.keys()].map((c) => [c, new Map()]))
  /** collection → its digest, kept up to date as entries change. */
  const prints = new Map([...modes.keys()].map((c) => [c, newDigest()]))
  /** author → bytes */
  const authors = new Map()
  /** [seq, collection, id], in order; stale slots are skipped when read. */
  let log = []
  let seq = 0
  let bytes = 0
  let fromSnapshot = 0
  const waiters = new Map() // check → address

  const count = () => [...data.values()].reduce((n, m) => n + m.size, 0)

  /** Merges one already-checked entry. Returns whether it changed anything. */
  function merge(e, json = JSON.stringify(e)) {
    const map = data.get(e.c)
    const id = idOf(modes.get(e.c), e)
    const had = map.get(id)
    if (had && !wins(e, had.e)) return false
    if (had) {
      toggle(prints.get(e.c), id, had.e)
      authors.set(had.e.by, authors.get(had.e.by) - had.size)
    }
    toggle(prints.get(e.c), id, e)
    const size = Buffer.byteLength(json) + 64
    bytes += size - (had?.size ?? 0)
    authors.set(e.by, (authors.get(e.by) ?? 0) + size)
    map.set(id, { e, seq: ++seq, json, size })
    log.push([seq, e.c, id])
    if (log.length > 1024 && log.length > 2 * count()) log = log.filter(([s, c, i]) => data.get(c).get(i)?.seq === s)
    return true
  }

  function loadSnapshot() {
    if (!snapshot || !existsSync(snapshot)) return
    try {
      const snap = JSON.parse(readFileSync(snapshot, 'utf8'))
      if (snap.app !== app) throw new Error(`it belongs to "${snap.app}", and this app is "${app}"`)
      // The signatures were checked when the snapshot was taken (snapshot.mjs).
      for (const raw of snap.entries) {
        if (badShape(raw, clock())) continue
        const e = clean(raw)
        if (!modes.has(e.c) || !mayWrite(modes.get(e.c), e, admins) || bytes > maxBytes) continue
        if (merge(e)) fromSnapshot++
      }
    } catch (err) {
      console.error('Shipyard Store: could not use the snapshot:', err.message)
    }
  }
  loadSnapshot()

  // ── rate limits: token buckets per address, best effort and per replica ────
  const buckets = new Map()
  function take(ip, n, size) {
    const now = clock()
    let b = buckets.get(ip)
    if (b) buckets.delete(ip) // back in at the end: the Map stays in order of use
    else b = { left: burst, bytes: byteBurst, at: now }
    buckets.set(ip, b)
    if (buckets.size > 10_000) buckets.delete(buckets.keys().next().value)
    const min = Math.max(0, now - b.at) / 60_000
    b.left = Math.min(burst, b.left + min * perIpPerMinute)
    b.bytes = Math.min(byteBurst, b.bytes + min * bytesPerMinute)
    b.at = now
    if (b.left < n || b.bytes < size) return false
    b.left -= n
    b.bytes -= size
    return true
  }
  // Cloudflare sets cf-connecting-ip itself, whatever the client sent. The
  // last X-Forwarded-For hop is the one the proxy in front of us added.
  const ipOf = (req) => String(req.headers['cf-connecting-ip'] || String(req.headers['x-forwarded-for'] ?? '').split(',').pop().trim() || req.socket?.remoteAddress || '?').slice(0, 64)

  // ── the requests ───────────────────────────────────────────────────────────
  let inFlight = 0
  function sendText(res, status, s) {
    if (res.writableEnded || res.destroyed) return
    const size = Buffer.byteLength(s)
    if (size > 64 * 1024) {
      // Slow readers hold memory; past a point they wait their turn.
      if (inFlight + size > maxInFlight) return sendText(res, 503, JSON.stringify({ id: replica, now: clock(), error: 'busy; try again in a moment' }))
      inFlight += size
      let done = false
      const end = () => {
        if (!done) inFlight -= size
        done = true
      }
      res.on?.('close', end)
      res.on?.('finish', end)
    }
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-length': size })
    res.end(s)
  }
  const send = (res, status, body) => sendText(res, status, JSON.stringify({ id: replica, now: clock(), ...body }))
  /** Entries are sent as the text they were stored with: nothing is serialized twice. */
  const sendEntries = (res, body, cells) => {
    const head = JSON.stringify({ id: replica, now: clock(), ...body })
    sendText(res, 200, `${head.slice(0, -1)},"entries":[${cells.map((c) => c.json).join(',')}]}`)
  }

  /** The caller's place on this replica: cur=replicaA:12,replicaB:9. */
  function cursor(q) {
    for (const part of (q.get('cur') ?? '').split(',').slice(0, 64)) {
      const [id, n] = part.split(':')
      if (id === replica) return Math.min(Math.max(Math.floor(Number(n)) || 0, 0), seq)
    }
    return 0
  }
  function wanted(q) {
    const c = q.get('c')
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
    const cells = []
    let size = 0
    let at = since
    for (let i = lo; i < log.length; i++) {
      const [s, c, id] = log[i]
      const cell = data.get(c).get(id)
      if (cell.seq === s && want.has(c)) {
        if (size + cell.size > pageBytes && cells.length) return { seq: at, cells, more: true }
        cells.push(cell)
        size += cell.size
      }
      at = s
    }
    return { seq, cells, more: false }
  }
  const sendPage = (res, { cells, ...body }, extra) => sendEntries(res, { ...body, ...extra }, cells)

  function wake() {
    for (const check of [...waiters.keys()]) {
      try {
        check()
      } catch (err) {
        console.error('Shipyard Store:', err)
        waiters.delete(check)
      }
    }
  }

  function wait(req, res, q) {
    let since = cursor(q)
    const want = wanted(q)
    if (!want.size) return send(res, 400, { error: 'no such collection' })
    // What the reader just got from another replica: not worth an answer.
    const known = new Set((q.get('k') ?? '').split(',', 64).filter(Boolean))
    const fresh = () => {
      const p = page(since, want)
      return known.size && !p.more ? { ...p, cells: p.cells.filter(({ e }) => !known.has(markOf(idOf(modes.get(e.c), e), e))) } : p
    }
    const now = fresh()
    if (now.cells.length) return sendPage(res, now)
    const ip = ipOf(req)
    let same = 0
    for (const other of waiters.values()) if (other === ip) same++
    if (waiters.size >= maxWaiters || same >= 64) return sendPage(res, now, { busy: true })
    since = now.seq
    const done = () => {
      clearTimeout(timer)
      waiters.delete(check)
      res.off?.('close', done)
    }
    const check = () => {
      const p = fresh()
      if (!p.cells.length) return void (since = p.seq)
      done()
      sendPage(res, p)
    }
    const timer = setTimeout(() => {
      done()
      sendPage(res, fresh())
    }, holdMs)
    waiters.set(check, ip)
    res.on?.('close', done)
  }

  /** Like wait, but the answer stays open and every change is written to it: nothing is lost to asking again. */
  function stream(req, res, q) {
    let since = cursor(q)
    const want = wanted(q)
    if (!want.size) return send(res, 400, { error: 'no such collection' })
    const ip = ipOf(req)
    let same = 0
    for (const other of waiters.values()) if (other === ip) same++
    if (waiters.size >= maxWaiters || same >= 64) return send(res, 503, { error: 'busy; try again in a moment' })
    const known = new Set((q.get('k') ?? '').split(',', 64).filter(Boolean))
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no', 'x-content-type-options': 'nosniff' })
    let over = false
    const done = () => {
      if (over) return
      over = true
      clearTimeout(end)
      clearInterval(beat)
      waiters.delete(check)
      if (!res.writableEnded && !res.destroyed) res.end()
    }
    const put = (body, cells) => {
      const head = JSON.stringify({ id: replica, now: clock(), ...body })
      res.write(`data: ${head.slice(0, -1)},"entries":[${cells.map((c) => c.json).join(',')}]}\n\n`)
    }
    const check = (hello = false) => {
      for (;;) {
        if (over) return
        // a reader that can't keep up starts over rather than filling memory
        if (res.writableLength > 1024 * 1024) return done()
        const p = page(since, want)
        const cells = p.cells.filter(({ e }) => !known.has(markOf(idOf(modes.get(e.c), e), e)))
        since = p.seq
        if (cells.length || hello) put({ seq: p.seq, ...(hello && { hello: true, admins }) }, cells)
        hello = false
        if (!p.more) return
      }
    }
    const end = setTimeout(done, streamMs)
    const beat = setInterval(() => {
      if (!over) res.write(`data: ${JSON.stringify({ id: replica, now: clock(), seq: since, entries: [] })}\n\n`)
    }, beatMs)
    waiters.set(check, ip)
    res.on?.('close', done)
    res.on?.('error', done)
    check(true)
  }

  function readBody(req) {
    return new Promise((ok, no) => {
      const parts = []
      let n = 0
      req.on('data', (d) => {
        n += d.length
        if (n > LIMITS.pushBytes) no(Object.assign(new Error('too large'), { status: 413 }))
        else parts.push(d)
      })
      req.on('end', () => ok(Buffer.concat(parts).toString('utf8')))
      req.on('error', no)
      req.on('close', () => no(new Error('closed')))
    })
  }

  async function push(req, res) {
    let body
    try {
      body = JSON.parse(await readBody(req))
    } catch (e) {
      send(res, e.status ?? 400, { error: e.status ? `send at most ${LIMITS.pushBytes} bytes at a time` : 'not JSON' })
      if (e.status) res.on?.('finish', () => req.destroy?.())
      return
    }
    const list = body?.entries
    if (!Array.isArray(list) || list.length > 500) return send(res, 400, { error: 'entries must be a list of at most 500' })
    const ip = ipOf(req)
    if (!take(ip, 1, 0)) return send(res, 429, { error: 'too many writes from your address; try again in a minute' })
    const refused = []
    const newer = []
    let changed = 0
    for (let i = 0; i < list.length; i++) {
      const no = (why, retry = false) => refused.push({ i, why, ...(retry && { retry }) })
      const bad = badShape(list[i], clock())
      if (bad) {
        no(bad, bad === 'dated in the future')
        continue
      }
      const e = clean(list[i])
      const mode = modes.get(e.c)
      if (!mode) {
        no('no such collection')
        continue
      }
      if (!mayWrite(mode, e, admins)) {
        no('not allowed')
        continue
      }
      const id = idOf(mode, e)
      const had = data.get(e.c).get(id)
      if (had && !wins(e, had.e)) {
        if (had.e.sig !== e.sig) newer.push(i) // a later version, or a moderator's removal, is here
        continue
      }
      const json = JSON.stringify(e)
      const size = Buffer.byteLength(json) + 64
      const grows = size - (had?.size ?? 0)
      // Removing is always possible, up to the reserve.
      if (bytes + grows > maxBytes + (e.v === null ? reserve : 0)) {
        no('the store is full', true)
        continue
      }
      if (e.v !== null && !e.m && (authors.get(e.by) ?? 0) + size - (had?.e.by === e.by ? had.size : 0) > maxPerAuthor) {
        no('you’ve reached what one person can keep here', true)
        continue
      }
      // Only new entries count against the limit: putting back what another
      // replica lost, or sending one twice, is how this is meant to work.
      if (!take(ip, 1, size)) {
        no('too many writes from your address; try again in a minute', true)
        continue
      }
      if (!(await verify(app, e))) {
        no('the signature doesn’t match')
        continue
      }
      if (merge(e, json)) changed++
    }
    if (changed) wake()
    send(res, 200, { seq, changed, refused, newer })
  }

  /** Which buckets differ from the caller's digest, and what this replica has in as many of them as fit an answer. */
  function compare(q) {
    const c = q.get('c')
    const theirs = q.get('d') ?? ''
    if (!data.has(c) || theirs.length !== BUCKETS * 16) return null
    const differ = new Set(hexDigest(prints.get(c)).flatMap((x, i) => (x === theirs.slice(i * 16, i * 16 + 16) ? [] : [i])))
    if (!differ.size) return { off: [], have: [], more: false }
    const lines = new Map([...differ].map((b) => [b, []]))
    for (const [id, { e }] of data.get(c)) lines.get(bucketOf(id))?.push([id, e.t, markOf(id, e), e.m ? 1 : 0])
    const off = []
    const have = []
    let size = 0
    for (const [b, list] of lines) {
      const s = list.reduce((n, l) => n + l[0].length + 60, 0)
      if (off.length && size + s > 512 * 1024) return { off, have, more: true }
      off.push(b)
      have.push(...list)
      size += s
    }
    return { off, have, more: false }
  }

  /** One of n parts of everything; the same entry is in the same part on every replica. */
  function exportPart(q) {
    const [i, n] = (q.get('part') ?? '0/1').split('/').map(Number)
    if (!Number.isInteger(n) || n < 1 || n > 256 || !(i >= 0 && i < n)) return null
    const cells = []
    let size = 0
    for (const [c, map] of data)
      for (const [id, cell] of map) {
        if (n > 1 && partOf(`${c}/${id}`, n) !== i) continue
        size += cell.size
        if (size > 8 * MB) return { n, cells: [], tooBig: true }
        cells.push(cell)
      }
    return { n, cells }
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
    admins,
    collections: Object.fromEntries([...data].map(([c, m]) => [c, { mode: modes.get(c), entries: m.size }])),
  })

  async function handle(req, res) {
    // Not new URL(): it throws on paths like "//".
    const [pathname, query = ''] = String(req.url).split('?', 2)
    if (pathname !== base && !pathname.startsWith(base + '/')) return false
    const what = pathname.slice(base.length + 1)
    try {
      const q = new URLSearchParams(query)
      if (req.method === 'POST' && what === 'push') await push(req, res)
      else if (req.method !== 'GET') send(res, 405, { error: 'use GET, or POST to push' })
      else if (CLIENT_FILES.has(what)) {
        res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'public, max-age=300' })
        res.end(readFileSync(join(HERE, what)))
      } else if (what === 'info') send(res, 200, info())
      else if (what === 'pull') sendPage(res, page(cursor(q), wanted(q)))
      else if (what === 'wait') wait(req, res, q)
      else if (what === 'stream') stream(req, res, q)
      else if (what === 'compare') {
        const r = compare(q)
        if (r) send(res, 200, r)
        else send(res, 400, { error: 'needs a collection and a digest' })
      } else if (what === 'export') {
        const r = exportPart(q)
        if (!r) send(res, 400, { error: 'part is i/n, n up to 256' })
        else sendEntries(res, { app, n: r.n, ...(r.tooBig && { tooBig: true }) }, r.cells)
      } else send(res, 404, { error: 'nothing here' })
    } catch (err) {
      console.error('Shipyard Store:', err)
      if (!res.headersSent) send(res, 500, { error: 'the store failed to answer' })
    }
    return true
  }

  return { handle, info, replica, merge, data }
}
