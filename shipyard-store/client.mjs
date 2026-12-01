// Shipyard Store — the browser half. No dependencies.
//
//   import { openStore } from '/_store/client.mjs'
//   const store = await openStore({ app: 'guestbook', collections: { notes: 'own' } })
//   await store.put('notes', 'hello', { text: 'Hi' })
//   store.subscribe('notes', (items) => render(items))
//
// What it does that fetch() wouldn't: signs each write with this browser's own
// key, sends it until every replica has it, keeps a local copy (so it
// works offline and can put back what a replica lost), and checks every
// signature it reads, so no replica can make up an entry.

import { LIMITS, REPLICA, badShape, b64u, bucketOf, clean, digest, idOf, lowS, markOf, mayWrite, signedBytes, verify, wins } from './core.mjs'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** In memory: for tests, and for browsers that refuse IndexedDB (private windows). */
export function memoryBackend() {
  const entries = new Map()
  let key = null
  return {
    loadKey: async () => key,
    saveKey: async (k) => (key ??= k),
    replaceKey: async (k) => void (key = k),
    all: async () => [...entries.values()],
    put: async (list) => list.forEach(({ id, e }) => entries.set(id, e)),
  }
}

/** IndexedDB: one database per app, holding the device key and every entry seen. */
export async function idbBackend(app) {
  const req = (r) => new Promise((ok, no) => ((r.onsuccess = () => ok(r.result)), (r.onerror = () => no(r.error))))
  const open = indexedDB.open(`shipyard-store:${app}`, 1)
  open.onupgradeneeded = () => {
    open.result.createObjectStore('entries')
    open.result.createObjectStore('key')
  }
  const db = await req(open)
  db.onversionchange = () => db.close()
  return {
    loadKey: () => req(db.transaction('key').objectStore('key').get('device')),
    // Two tabs opening at once must end up with one key: the first one saved wins.
    saveKey: async (k) => {
      const s = db.transaction('key', 'readwrite').objectStore('key')
      const had = await req(s.get('device'))
      if (had) return had
      await req(s.put(k, 'device'))
      return k
    },
    replaceKey: (k) => req(db.transaction('key', 'readwrite').objectStore('key').put(k, 'device')),
    all: () => req(db.transaction('entries').objectStore('entries').getAll()),
    put: (list) =>
      new Promise((ok, no) => {
        const tx = db.transaction('entries', 'readwrite')
        for (const { id, e } of list) tx.objectStore('entries').put(e, id)
        tx.oncomplete = () => ok()
        tx.onerror = tx.onabort = () => no(tx.error)
      }),
  }
}

const P256 = { name: 'ECDSA', namedCurve: 'P-256' }
async function deviceKey(backend, exportable) {
  let k = await backend.loadKey()
  if (!k) {
    // Not extractable, unless the app lets people take their key with them
    // (exportable): the page can sign with it, but can't read or leak it.
    const pair = await crypto.subtle.generateKey(P256, exportable, ['sign', 'verify'])
    k = await backend.saveKey(pair)
  }
  return { sign: k.privateKey, pub: b64u.enc(await crypto.subtle.exportKey('raw', k.publicKey)) }
}

const CODE = /^id1_([\w-]{43})([\w-]{43})([\w-]{43})$/
/** The key as text, to be the same author in another browser. Whoever has it can write as you. */
async function keyToCode(key) {
  if (!key.extractable) throw new Error('this key was made to stay in this browser')
  const { x, y, d } = await crypto.subtle.exportKey('jwk', key)
  return `id1_${x}${y}${d}`
}
async function codeToKey(code) {
  const m = CODE.exec(String(code).trim())
  if (!m) throw new Error('that isn’t a complete ID code')
  const jwk = { kty: 'EC', crv: 'P-256', x: m[1], y: m[2] }
  let pair
  try {
    pair = {
      privateKey: await crypto.subtle.importKey('jwk', { ...jwk, d: m[3] }, P256, true, ['sign']),
      publicKey: await crypto.subtle.importKey('jwk', jwk, P256, true, ['verify']),
    }
    const probe = new Uint8Array(16)
    const how = { name: 'ECDSA', hash: 'SHA-256' }
    if (!(await crypto.subtle.verify(how, pair.publicKey, await crypto.subtle.sign(how, pair.privateKey, probe), probe))) throw new Error()
  } catch {
    throw new Error('that ID code has a mistake in it')
  }
  return pair
}

/** Entries are handed to the app as they are; frozen, so it can't change what was signed. */
function freeze(v) {
  if (v && typeof v === 'object') {
    Object.values(v).forEach(freeze)
    Object.freeze(v)
  }
  return v
}

export async function openStore(config) {
  const { app, collections, base = '/_store', replicas = 3, fetch: f = (...a) => fetch(...a), clock = Date.now, live = true, waitMs = 14_000, exportable = false } = config
  const modes = new Map(Object.entries(collections))
  // Browsers may refuse IndexedDB, or only refuse to keep a key in it. Then
  // everything stays in memory, and this page is a new author next time.
  let backend = config.backend
  let me
  let kept
  try {
    backend ??= await idbBackend(app)
    me = await deviceKey(backend, exportable)
    kept = await backend.all()
  } catch (err) {
    console.warn('Shipyard Store: this browser won’t keep data, so it stays in this page only.', err)
    backend = memoryBackend()
    me = await deviceKey(backend, exportable)
    kept = []
  }
  /** collection → id → entry: this browser's copy of everything it has seen. */
  const data = new Map([...modes.keys()].map((c) => [c, new Map()]))
  /** `${c} ${id}` → { e, acks: Set<replica>, no: Map<replica, why>, newer: Set<replica> } — own writes not on every replica yet. */
  const pending = new Map()
  /** replica → { seq, at, skew, admins } */
  const seen = new Map()
  /** sig → replicas that refused it for good: it isn't offered to those again. One replica's word counts for itself only. */
  const refusedBy = new Map()
  const subs = new Map([...modes.keys()].map((c) => [c, new Set()]))
  const statusSubs = new Set()
  const tabs = typeof BroadcastChannel === 'function' && !config.backend ? new BroadcastChannel(`shipyard-store:${app}`) : null
  let closed = false
  let online = false
  let fails = 0
  let lastError = null
  const known = () => [...seen.values()]
  /**
   * The servers' time. This device's clock is used unless two replicas agree
   * it's off: one with a wrong (or made up) clock can't move it.
   */
  function now() {
    const off = known().map((r) => r.skew).filter((x) => Math.abs(x) > 5000).sort((a, b) => a - b)
    const agreed = off.find((x, i) => i + 1 < off.length && off[i + 1] - x < 10_000)
    return clock() + (agreed ?? 0)
  }
  /** Whose removals count: what the page says, or what most replicas say. */
  function admins() {
    if (config.admins) return config.admins
    const votes = new Map()
    for (const r of known()) if (r.admins) votes.set(JSON.stringify(r.admins), (votes.get(JSON.stringify(r.admins)) ?? 0) + 1)
    const best = [...votes].sort((a, b) => b[1] - a[1])[0]
    return best ? JSON.parse(best[0]) : []
  }
  /** `${c} ${id}` → { sig, acks }: the replicas that confirmed a write from this page. */
  const confirmed = new Map()

  const row = (id, e) => ({ key: e.k, value: e.v, at: e.t, by: e.by, mine: e.by === me.pub, id })
  const list = (c) =>
    [...data.get(c)]
      .filter(([, e]) => e.v !== null && e.v !== undefined)
      .map(([id, e]) => ({ ...row(id, e), saved: savedOn(c, id) }))
      .sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1))
  const savedOn = (c, id) => {
    const p = pending.get(`${c} ${id}`)
    if (p) return p.acks.size
    const done = confirmed.get(`${c} ${id}`)
    return done && done.sig === data.get(c).get(id)?.sig ? done.acks.size : undefined // undefined: not written from this page
  }
  const status = () => ({ online, me: me.pub, replicas: [...seen.keys()], pending: pending.size, error: lastError })
  /** A subscriber that throws is its own problem, not the sync's. */
  const tell = (fn, x) => {
    try {
      fn(x)
    } catch (err) {
      console.error(err)
    }
  }
  const emit = (cs) => {
    for (const c of cs) for (const fn of [...(subs.get(c) ?? [])]) tell(fn, list(c))
  }
  const emitStatus = () => [...statusSubs].forEach((fn) => tell(fn, status()))

  function mergeLocal(entries) {
    const changed = []
    for (const e of entries) {
      const map = data.get(e.c)
      const id = idOf(modes.get(e.c), e)
      const had = map.get(id)
      if (had && !wins(e, had)) continue
      map.set(id, freeze(e))
      changed.push({ c: e.c, id, e })
      recall(id, e)
      // Superseded (by moderation, or by this author from another tab): stop sending the old one.
      const p = pending.get(`${e.c} ${id}`)
      if (p && p.e.sig !== e.sig) pending.delete(`${e.c} ${id}`)
    }
    return changed
  }
  async function keep(changed) {
    if (!changed.length) return
    await backend.put(changed.map(({ c, id, e }) => ({ id: `${c} ${id}`, e }))).catch((err) => (lastError = `this browser couldn’t keep a copy: ${err?.message ?? err}`))
    emit(new Set(changed.map((x) => x.c)))
  }

  /** What came in or went out lately: the other replicas have it too, and needn't send it again. */
  const recent = new Map()
  function recall(id, e) {
    recent.set(markOf(id, e), clock())
    if (recent.size > 48) recent.delete(recent.keys().next().value)
  }
  const lately = () => [...recent].filter(([, t]) => clock() - t < 30_000).map(([m]) => m).join(',')

  /** Entries from a replica: checked like the server checks them, signature included. */
  async function accept(entries) {
    const good = []
    for (const raw of entries) {
      if (badShape(raw, now() + LIMITS.ahead) || !data.has(raw.c)) continue
      const e = clean(raw)
      if (!mayWrite(modes.get(e.c), e, admins())) continue
      const had = data.get(e.c).get(idOf(modes.get(e.c), e))
      if (had && !wins(e, had)) continue
      if (await verify(app, e)) good.push(e)
    }
    const changed = mergeLocal(good)
    await keep(changed)
    if (changed.length) tabs?.postMessage(changed.map((x) => x.e))
    return changed.length
  }

  /** The reads that wait for news, so they can be started over when the page comes back. */
  const reading = new Set()
  const startOver = () => [...reading].forEach((c) => c.abort(STARTOVER))
  const STARTOVER = new Error('reading again')
  /** A replica spoke: it's there, and this is its time. */
  function heard(body) {
    const was = seen.get(body.id) ?? { seq: 0, skew: 0, admins: null }
    was.at = clock()
    if (typeof body.now === 'number') was.skew = body.now - clock()
    if (Array.isArray(body.admins)) was.admins = body.admins.filter((x) => typeof x === 'string').slice(0, 64)
    seen.set(body.id, was)
    forget()
    online = true
    fails = 0
    lastError = null
  }
  async function call(path, init, timeout = 10_000, ctl = new AbortController()) {
    const t = setTimeout(() => ctl.abort(), timeout)
    try {
      const r = await f(`${base}/${path}`, { cache: 'no-store', ...init, signal: ctl.signal })
      const body = await r.json().catch(() => null)
      if (!r.ok || !REPLICA.test(body?.id ?? '')) throw Object.assign(new Error(body?.error ?? `the store answered ${r.status}`), { status: r.status })
      heard(body)
      return body
    } catch (e) {
      if (ctl.signal.reason === STARTOVER) throw STARTOVER // our own doing: nothing is wrong
      online = false
      fails++
      lastError = e.message
      throw e
    } finally {
      clearTimeout(t)
    }
  }
  const post = (entries) => call('push', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ entries }) })
  const cur = () => [...seen].map(([id, s]) => `${id}:${s.seq}`).join(',')
  /** Moves our place on a replica forward, unless it was reset while the answer was on its way. */
  const took = (r, rereads) => {
    const s = seen.get(r.id)
    if (s && Number.isSafeInteger(r.seq) && (s.reread ?? 0) === (rereads.get(r.id) ?? 0)) s.seq = Math.max(s.seq, r.seq)
  }
  /** Replicas that stopped answering (a redeploy or a miner change) fall off the list. */
  function forget() {
    const ids = [...seen].sort((a, b) => b[1].at - a[1].at)
    for (const [i, [id, s]] of ids.entries()) if (i >= 12 || (i > replicas && clock() - s.at > 60_000)) seen.delete(id)
  }

  // ── sending ────────────────────────────────────────────────────────────────
  /** Splits entries so each push stays under the server's size limit. */
  function chunks(entries) {
    const out = []
    let now = []
    let size = 0
    for (const e of entries) {
      const n = JSON.stringify(e).length * 3 + 8 // UTF-8 can take three bytes a character
      if (now.length && (size + n > LIMITS.pushBytes - 1024 || now.length >= 200)) {
        out.push(now)
        now = []
        size = 0
      }
      now.push(e)
      size += n
    }
    if (now.length) out.push(now)
    return out
  }
  /** Notes a replica's refusals. Returns the positions it didn't take. */
  function refuse(sent, r) {
    const out = new Set()
    const mine = (e) => {
      const p = e && pending.get(`${e.c} ${idOf(modes.get(e.c), e)}`)
      return p && p.e.sig === e.sig ? p : null
    }
    for (const x of Array.isArray(r.refused) ? r.refused : []) {
      const e = sent[x?.i]
      if (!e) continue
      out.add(x.i)
      lastError = String(x.why ?? 'refused')
      if (x.retry) continue
      if (!refusedBy.has(e.sig)) refusedBy.set(e.sig, new Set())
      if (refusedBy.get(e.sig).size < 12) refusedBy.get(e.sig).add(r.id)
      mine(e)?.no.set(r.id, lastError)
    }
    for (const i of Array.isArray(r.newer) ? r.newer : []) mine(sent[i])?.newer.add(r.id)
    return out
  }

  /** Done with a write, one way or the other; `saved` reads how it went. */
  const outcomes = new Map()
  function settle(key, p) {
    pending.delete(key)
    outcomes.set(p.e.sig, { n: p.acks.size, why: p.acks.size ? null : [...p.no.values()][0], superseded: p.newer.size > p.acks.size / 2 && p.newer.size > 0 })
    if (outcomes.size > 500) outcomes.delete(outcomes.keys().next().value)
  }

  // A new write cuts the waiting short: it goes out with the next round, now.
  const naps = new Set()
  const nap = (ms) =>
    new Promise((r) => {
      const end = () => {
        clearTimeout(t)
        naps.delete(end)
        r(null)
      }
      const t = setTimeout(end, ms)
      naps.add(end)
    })
  let flushing = null
  function flush() {
    return (flushing ??= flushNow().finally(() => (flushing = null)))
  }
  async function flushNow() {
    // Requests land on a random replica, so it takes a few to reach all three:
    // 5.5 on average, and 99% of the time within 15.
    let same = 0
    let later = false // refused for now (full, or dated ahead): the next round tries again
    while (pending.size && !closed && !later && same < 14) {
      const groups = chunks([...pending.values()].map((p) => p.e))
      let news = false
      for (const g of groups) {
        const answered = (r) => {
          const bad = refuse(g, r)
          if (r.refused?.some((x) => x.retry)) later = true
          g.forEach((e, i) => {
            const key = `${e.c} ${idOf(modes.get(e.c), e)}`
            const p = pending.get(key)
            if (bad.has(i)) return
            if (!p || p.e.sig !== e.sig) {
              // settled while this answer was on its way: it still counts
              const done = confirmed.get(key)
              if (done?.sig === e.sig) done.acks.add(r.id)
              return
            }
            if (!p.acks.has(r.id)) {
              p.acks.add(r.id)
              news = true
            }
            confirmed.set(key, { sig: e.sig, acks: p.acks })
            if (p.acks.size >= replicas) settle(key, p)
          })
          emit(new Set(g.map((e) => e.c)))
          emitStatus()
        }
        // As many at once as there are replicas, so most writes are everywhere
        // after two rounds. Each answer counts when it comes, and one slow
        // request doesn't hold up the next round.
        const tries = Array.from({ length: replicas }, () => post(g).then((r) => (answered(r), null), (err) => err))
        const all = Promise.all(tries)
        const some = Promise.any(tries.map((t) => t.then((err) => (err ? Promise.reject(err) : null)))).then(() => nap(200), () => all)
        const first = await Promise.race([all, some, nap(1500)])
        if (Array.isArray(first) && first.every(Boolean)) throw first[0]
      }
      // Refused by everyone reached: more tries won't change it.
      for (const [key, p] of pending) if (!p.acks.size && p.no.size >= Math.min(replicas, Math.max(seen.size, 1)) && same > 3) settle(key, p)
      same = news ? 0 : same + 1
      if (same) await nap(Math.min(40 * same, 400))
    }
    // Fewer replicas than expected are running (for example right after a
    // deploy, or on a laptop). At least one has it: the healing pass gives it
    // to the others when they're back.
    if (!closed) for (const [key, p] of pending) if (p.acks.size || (p.no.size && !later)) settle(key, p)
    emitStatus()
  }

  // ── healing: compare with whichever replica answers, then fix both sides ───
  async function heal() {
    await call('info') // its time and admins
    const errs = await Promise.all([...data.keys()].filter((c) => data.get(c).size).map((c) => healOne(c).then(() => null, (err) => err))) // an empty one has nothing to give; pulling brings the rest
    const gone = errs.find((err) => err && (!err.status || err.status >= 500)) // offline, not just that collection
    if (gone) throw gone
  }
  async function healOne(c) {
    // One request, so the comparison and the answer are the same replica's.
    const { id, off, have } = await call(`compare?c=${c}&d=${digest(data.get(c)).join('')}`)
    if (!Array.isArray(off) || !Array.isArray(have)) return
    const there = new Map(have.filter(Array.isArray).map(([i, t, mark, m]) => [i, { t, mark, m }]))
    const inOff = new Set(off)
    // What this page wrote and this replica holds, however it got there.
    let more = false
    for (const [i, e] of data.get(c)) {
      const done = confirmed.get(`${c} ${i}`)
      if (done?.sig !== e.sig || done.acks.has(id) || (inOff.has(bucketOf(i)) && there.get(i)?.mark !== markOf(i, e))) continue
      done.acks.add(id)
      more = true
    }
    if (more) emit([c])
    if (!off.length) return
    const give = []
    for (const [i, e] of data.get(c)) {
      if (!inOff.has(bucketOf(i)) || refusedBy.get(e.sig)?.has(id)) continue
      const h = there.get(i)
      if (!h || (h.mark !== markOf(i, e) && !behind(e, h))) give.push(e)
    }
    // Until it lands on that replica (one in three does). The others ignore
    // what they already have.
    for (const g of chunks(give)) {
      for (let n = 0; n < 10; n++) {
        const r = await post(g)
        const bad = refuse(g, r)
        g.forEach((e, x) => {
          const done = confirmed.get(`${c} ${idOf(modes.get(c), e)}`)
          if (!bad.has(x) && done?.sig === e.sig) done.acks.add(r.id)
        })
        if (r.id === id) break
      }
    }
    if (give.length) emit([c])
    const lack = [...there].some(([i, h]) => {
      const e = data.get(c).get(i)
      return !e || (h.mark !== markOf(i, e) && !ahead(e, h))
    })
    // Read that replica from the start, but not over and over: what it can
    // never give us (entries that don't check out) would cost that each time.
    const s = seen.get(id)
    if (lack && s && clock() - (s.reread ?? 0) > 60_000) {
      s.seq = 0
      s.reread = clock()
      startOver() // an open stream wouldn't go back
    }
  }
  /** Same order as wins(), as far as a bucket line tells: the same time means "maybe", so neither is sure. */
  const ahead = (e, h) => ((e.m ? 1 : 0) !== h.m ? !h.m : e.t > h.t)
  const behind = (e, h) => ((e.m ? 1 : 0) !== h.m ? Boolean(h.m) : e.t < h.t)

  // ── the loop ───────────────────────────────────────────────────────────────
  // A covered or background page keeps up as if it were in front: someone with
  // two windows reads both. Only a page that's been away for a while slows down.
  let away = 0
  const hidden = () => typeof document !== 'undefined' && document.hidden
  const dormant = () => hidden() && away > 0 && Date.now() - away > 300_000
  let rested = () => {}
  const rest = (ms) =>
    new Promise((r) => {
      const t = setTimeout(r, ms)
      rested = () => {
        clearTimeout(t)
        r(null)
      }
    })
  let lastHeal = 0
  let heardAt = Date.now()
  /** The page is back (in front, from the cache, from sleep, online): read now. A connection may have died meanwhile. */
  function back() {
    away = hidden() ? away || Date.now() : 0
    if (hidden()) return
    lastHeal = Math.min(lastHeal, clock() - 15_000)
    rested()
    if (Date.now() - heardAt > 12_000) startOver()
    if (pending.size) flush().catch(() => {})
  }
  async function pull(path) {
    for (let i = 0; ; i++) {
      const rereads = new Map([...seen].map(([id, s]) => [id, s.reread ?? 0]))
      const ctl = new AbortController()
      reading.add(ctl)
      let r
      try {
        r = await call(`${path}?${place(path === 'wait')}`, undefined, waitMs + 1000, ctl)
      } finally {
        reading.delete(ctl)
      }
      await accept(Array.isArray(r.entries) ? r.entries : [])
      took(r, rereads)
      if (!r.more || i > 200) return r
      path = 'pull'
    }
  }
  const place = (marks) => `c=${[...data.keys()].join(',')}&cur=${cur()}${marks && recent.size ? `&k=${lately()}` : ''}`

  /** Streams aren't let through everywhere: then it's asking again and again, as before. */
  let noStreamUntil = 0
  const canStream = () => config.stream !== false && Date.now() > noStreamUntil
  /** One open answer, read until it ends. Throws when there's none, and stops using streams when the first words don't come. */
  async function stream() {
    const ctl = new AbortController()
    reading.add(ctl)
    const QUIET = new Error('nothing came')
    let timer = setTimeout(() => ctl.abort(QUIET), 5000)
    let hello = false
    let opened = false
    let reader = null
    try {
      const rereads = new Map([...seen].map(([id, s]) => [id, s.reread ?? 0]))
      const r = await f(`${base}/stream?${place(true)}`, { cache: 'no-store', signal: ctl.signal, headers: { accept: 'text/event-stream' } })
      if (!r.ok || !/event-stream/.test(r.headers.get('content-type') ?? '') || !r.body) {
        if (r.status !== 503) noStreamUntil = Date.now() + 120_000
        throw Object.assign(new Error(`the store answered ${r.status}`), { status: r.status })
      }
      opened = true
      reader = r.body.getReader()
      const text = new TextDecoder()
      let buf = ''
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buf += text.decode(value, { stream: true })
        if (buf.length > 16 * 1024 * 1024) throw new Error('too much at once')
        for (let i; (i = buf.indexOf('\n\n')) >= 0; ) {
          const line = buf.slice(0, i)
          buf = buf.slice(i + 2)
          if (!line.startsWith('data: ')) continue
          const body = JSON.parse(line.slice(6))
          if (!REPLICA.test(body?.id ?? '')) throw new Error('not a store')
          clearTimeout(timer)
          timer = setTimeout(() => ctl.abort(QUIET), 25_000) // it speaks every 8 s
          hello = true
          heardAt = Date.now()
          heard(body)
          await accept(Array.isArray(body.entries) ? body.entries : [])
          took(body, rereads)
          if (body.entries?.length || body.hello) emitStatus()
          chores()
        }
        if (dormant()) return
      }
      if (!hello) noStreamUntil = Date.now() + 120_000
    } catch (e) {
      if (ctl.signal.reason === STARTOVER) throw STARTOVER
      // opened, but no word of ours came out of it: something on the way holds it back or changes it
      if (!hello && (opened || ctl.signal.reason === QUIET)) noStreamUntil = Date.now() + 120_000
      else if (!hello) {
        online = false
        fails++
        lastError = e.message
      }
      throw e
    } finally {
      clearTimeout(timer)
      reading.delete(ctl)
      ctl.abort(STARTOVER)
    }
  }

  // Sending and healing go on beside reading: neither holds up what others write.
  let second = null
  function chores() {
    if (closed) return
    if (pending.size) flush().catch(() => {})
    if (!healing && clock() - lastHeal > (hidden() ? 120_000 : 20_000)) {
      lastHeal = clock()
      healing = heal().catch(() => {}).finally(() => (healing = null))
    }
    // Two streams land on two replicas most of the time, so one slow replica
    // doesn't make this reader slow.
    if (!second && replicas > 1 && !hidden() && canStream()) second = stream().catch(() => sleep(2000)).finally(() => (second = null))
  }
  let healing = null
  async function loop() {
    let started = false
    let quick = 0
    while (!closed) {
      try {
        if (!started) {
          await timed
          await pull('pull') // what's there, before comparing
          started = true
        }
        chores()
        const asked = Date.now()
        const live = !dormant() && canStream()
        const r = live ? await stream() : await pull(dormant() ? 'pull' : 'wait')
        heardAt = Date.now()
        emitStatus()
        // No timer between answers: in a background page a timer takes a second
        // or more. Only answers that keep coming at once are slowed down.
        quick = heardAt - asked < 100 ? quick + 1 : 0
        if (dormant()) await rest(30_000)
        else if (r?.busy) await rest(3000)
        else if (quick > 5) await rest(Math.min(50 * (quick - 5), 1000))
      } catch (e) {
        if (e === STARTOVER) continue
        // full: read without holding a place
        if (e?.status === 503 && started && (await pull('pull').then(() => true, () => false))) {
          await rest(3000)
          continue
        }
        emitStatus()
        // someone watching shouldn't wait long after a redeploy's gap
        if (!closed) await rest(1000 * 2 ** Math.min(Math.max(fails - 1, 0), hidden() ? 5 : 2) * (0.5 + Math.random() * 0.5))
      }
    }
  }

  // ── start: the local copy first, so the page has something before the network ──
  for (const e of kept) if (e && data.has(e.c)) mergeLocal([e])
  if (tabs) tabs.onmessage = (m) => keep(mergeLocal(m.data.filter((e) => data.has(e.c))))
  if (typeof document !== 'undefined' && typeof addEventListener === 'function') {
    document.addEventListener('visibilitychange', back)
    document.addEventListener('resume', back)
    for (const what of ['online', 'pageshow', 'focus']) addEventListener(what, back)
    back()
  }

  // Ask a few replicas for the time before the first write: a device whose
  // clock runs an hour fast would otherwise sign entries from the future.
  // Four can all land on one replica (one time in 27), and one isn't enough to
  // correct a clock: when it looks wrong, ask on until a second one answers.
  // Two that answered are enough to go on.
  const ask = () =>
    new Promise((done) => {
      const all = [1, 2, 3, 4].map(() => call('info', undefined, 3000).then(() => void (seen.size >= Math.min(2, replicas) && done(null)), () => {}))
      void Promise.all(all).then(done)
    })
  const timed = (async () => {
    await ask()
    for (let i = 0; i < 3 && replicas > 1 && !closed && seen.size === 1 && Math.abs(known()[0].skew) > 5000; i++) await ask()
  })()
  async function write(c, k, v, extra = {}) {
    if (!data.has(c)) throw new Error(`no collection "${c}"`)
    await Promise.race([timed, sleep(1500)])
    // Strictly later than what it replaces, so an edit always beats the version
    // it edits.
    const o = extra.o
    const e0 = { c, k, v: v === undefined ? null : JSON.parse(JSON.stringify(v)), t: 0, by: me.pub, ...extra }
    const id = idOf(modes.get(c), { ...e0, o })
    const had = data.get(c).get(id)
    e0.t = Math.max(Math.floor(now()), had && !had.m ? had.t + 1 : 0)
    const sig = b64u.enc(lowS(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, me.sign, signedBytes(app, e0))))
    const e = { ...e0, sig }
    const bad = badShape(e, now() + LIMITS.ahead)
    if (bad) throw new Error(bad)
    const changed = mergeLocal([e])
    if (!changed.length) throw new Error('a moderator removed this entry')
    pending.set(`${c} ${id}`, { e, acks: new Set(), no: new Map(), newer: new Set() })
    for (const end of [...naps]) end()
    await keep(changed)
    tabs?.postMessage([e])
    emitStatus()
    const saved = flush().then(
      async () => {
        if (pending.get(`${c} ${id}`)?.e.sig === sig) await flush()
        const out = outcomes.get(sig)
        if (out?.why) throw Object.assign(new Error(out.why), { refused: true })
        if (out) return { replicas: out.n, ...(out.superseded && { superseded: true }) }
        return { replicas: pending.get(`${c} ${id}`)?.acks.size ?? 0, queued: true }
      },
    ).catch((err) => {
      if (err.refused) throw err
      return { replicas: savedOn(c, id) ?? 0, queued: true } // offline: it goes out by itself later
    })
    saved.catch(() => {}) // an app may not care; no "unhandled" noise
    /** `saved` resolves once the replicas have it: { replicas } is how many confirmed. */
    return { id, saved }
  }

  if (live) void loop()

  return {
    me: me.pub,
    list,
    /** Admins only: removes everything one author has in a collection. */
    moderateAll: (c, owner) => Promise.all([...data.get(c).values()].filter((e) => e.by === owner && e.v !== null).map((e) => write(c, e.k, null, { m: true, o: owner }))),
    get: (c, k, by = me.pub) => data.get(c).get(modes.get(c) === 'own' ? `${by}/${k}` : k)?.v ?? undefined,
    put: (c, k, v) => write(c, k, v),
    remove: (c, k) => write(c, k, null),
    /** For the app's own admins: removes someone else's entry for good. */
    moderate: (c, owner, k) => write(c, k, null, { m: true, o: owner }),
    subscribe: (c, fn) => {
      subs.get(c).add(fn)
      tell(fn, list(c))
      return () => subs.get(c).delete(fn)
    },
    onStatus: (fn) => {
      statusSubs.add(fn)
      tell(fn, status())
      return () => statusSubs.delete(fn)
    },
    status,
    /** With `exportable`: this author as a code, and becoming one from a code (close the store and open it again after). */
    exportKey: () => keyToCode(me.sign),
    importKey: async (code) => {
      const pair = await codeToKey(code)
      await backend.replaceKey(pair)
      return b64u.enc(await crypto.subtle.exportKey('raw', pair.publicKey))
    },
    sync: async () => {
      await timed
      if (pending.size) await flush()
      await heal()
      await pull('pull')
    },
    close: () => {
      closed = true
      rested()
      startOver()
      if (typeof document !== 'undefined' && typeof removeEventListener === 'function') {
        document.removeEventListener('visibilitychange', back)
        document.removeEventListener('resume', back)
        for (const what of ['online', 'pageshow', 'focus']) removeEventListener(what, back)
      }
      tabs?.close()
    },
  }
}
