// Shipyard Store — the browser half. No dependencies.
//
//   import { openStore } from '/_store/client.mjs'
//   const store = await openStore({ app: 'guestbook', collections: { notes: 'own' } })
//   await store.put('notes', 'hello', { text: 'Hi' })
//   store.subscribe('notes', (items) => render(items))
//
// What it does that fetch() wouldn't: signs each write with a key only this
// browser has, sends it until every replica has it, keeps a local copy (so it
// works offline and can put back what a replica lost), and checks every
// signature it reads, so no replica can make up an entry.

import { LIMITS, badShape, b64u, bucketOf, digest, idOf, mayWrite, signedBytes, verify, wins } from './core.mjs'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** In memory: for tests, and for browsers that refuse IndexedDB (private windows). */
export function memoryBackend() {
  const entries = new Map()
  let key = null
  return {
    loadKey: async () => key,
    saveKey: async (k) => (key ??= k),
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

async function deviceKey(backend) {
  let k = await backend.loadKey()
  if (!k) {
    // Not extractable: the page can sign with it, but can't read or leak it.
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])
    k = await backend.saveKey(pair)
  }
  return { sign: k.privateKey, pub: b64u.enc(await crypto.subtle.exportKey('raw', k.publicKey)) }
}

export async function openStore(config) {
  const { app, collections, admins = [], base = '/_store', replicas = 3, fetch: f = (...a) => fetch(...a), clock = Date.now, live = true, waitMs = 14_000 } = config
  let backend = config.backend
  if (!backend) {
    try {
      backend = await idbBackend(app)
    } catch {
      backend = memoryBackend()
    }
  }
  const me = await deviceKey(backend)
  const modes = collections
  /** collection → id → entry: this browser's copy of everything it has seen. */
  const data = new Map(Object.keys(modes).map((c) => [c, new Map()]))
  /** `${c} ${id}` → { e, acks:Set<replica> } — this browser's own writes not on every replica yet. */
  const pending = new Map()
  /** replica → { seq, at } */
  const seen = new Map()
  const refusedSigs = new Map()
  const subs = new Map(Object.keys(modes).map((c) => [c, new Set()]))
  const statusSubs = new Set()
  const tabs = typeof BroadcastChannel === 'function' && !config.backend ? new BroadcastChannel(`shipyard-store:${app}`) : null
  let closed = false
  let online = false
  let fails = 0
  let lastError = null
  /** How far this device's clock is off the servers', once one has answered. */
  let skew = 0
  const now = () => clock() + skew
  /** `${c} ${id}` → { sig, n }: how many replicas confirmed a write from this page. */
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
    return done && done.sig === data.get(c).get(id)?.sig ? done.n : undefined // undefined: not written from this page
  }
  const status = () => ({ online, me: me.pub, replicas: [...seen.keys()], pending: pending.size, error: lastError })
  const emit = (cs) => {
    for (const c of cs) for (const fn of subs.get(c) ?? []) fn(list(c))
  }
  const emitStatus = () => statusSubs.forEach((fn) => fn(status()))

  function mergeLocal(entries) {
    const changed = []
    for (const e of entries) {
      const map = data.get(e.c)
      const id = idOf(modes[e.c], e)
      const had = map.get(id)
      if (had && !wins(e, had)) continue
      map.set(id, e)
      changed.push({ c: e.c, id, e })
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

  /** Entries from a replica: checked like the server checks them, signature included. */
  async function accept(entries) {
    const good = []
    for (const e of entries) {
      if (!e || !data.has(e.c) || badShape(e, now() + LIMITS.ahead) || !mayWrite(modes[e.c], e, admins)) continue
      const had = data.get(e.c).get(idOf(modes[e.c], e))
      if (had && !wins(e, had)) continue
      if (await verify(app, e)) good.push(e)
    }
    const changed = mergeLocal(good)
    await keep(changed)
    if (changed.length) tabs?.postMessage(changed.map((x) => x.e))
    return changed.length
  }

  async function call(path, init, timeout = 10_000) {
    const ctl = new AbortController()
    const t = setTimeout(() => ctl.abort(), timeout)
    try {
      const r = await f(`${base}/${path}`, { cache: 'no-store', ...init, signal: ctl.signal })
      const body = await r.json().catch(() => null)
      if (!r.ok || !body?.id) throw Object.assign(new Error(body?.error ?? `the store answered ${r.status}`), { status: r.status })
      if (!seen.has(body.id)) seen.set(body.id, { seq: 0, at: 0 })
      seen.get(body.id).at = clock()
      if (typeof body.now === 'number') skew = Math.abs(body.now - clock()) > 5000 ? body.now - clock() : 0
      online = true
      fails = 0
      lastError = null
      return body
    } catch (e) {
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
  const took = (r) => {
    const s = seen.get(r.id)
    s.seq = Math.max(s.seq, r.seq)
  }
  /** Replicas that stopped answering (a redeploy or a miner change) fall off the list. */
  function forget() {
    const ids = [...seen].sort((a, b) => b[1].at - a[1].at)
    for (const [id, s] of ids.slice(replicas + 1)) if (clock() - s.at > 60_000) seen.delete(id)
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
  function refuse(sent, r) {
    const out = new Set()
    for (const x of r.refused ?? []) {
      out.add(x.i)
      const e = sent[x.i]
      if (!e) continue
      if (x.retry) lastError = x.why
      else {
        refusedSigs.set(e.sig, x.why)
        pending.delete(`${e.c} ${idOf(modes[e.c], e)}`)
        lastError = x.why
      }
    }
    return out
  }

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
        // As many at once as replicas are still missing, so most writes are
        // everywhere after two rounds.
        const acks = Math.min(...g.map((e) => pending.get(`${e.c} ${idOf(modes[e.c], e)}`)?.acks.size ?? 0))
        const tries = await Promise.allSettled(Array.from({ length: Math.max(1, replicas - acks) }, () => post(g)))
        const answers = tries.filter((t) => t.status === 'fulfilled').map((t) => t.value)
        if (!answers.length) throw tries[0].reason
        for (const r of answers) {
          const bad = refuse(g, r)
          if (r.refused?.some((x) => x.retry)) later = true
          g.forEach((e, i) => {
            const key = `${e.c} ${idOf(modes[e.c], e)}`
            const p = pending.get(key)
            if (!p || bad.has(i) || p.e.sig !== e.sig) return
            if (!p.acks.has(r.id)) {
              p.acks.add(r.id)
              news = true
            }
            confirmed.set(key, { sig: e.sig, n: p.acks.size })
            if (p.acks.size >= replicas) pending.delete(key)
          })
        }
        emit(new Set(g.map((e) => e.c)))
        emitStatus()
      }
      same = news ? 0 : same + 1
      if (same) await sleep(Math.min(40 * same, 400))
    }
    // Fewer replicas than expected are running (for example right after a
    // deploy, or on a laptop). At least one has it: the healing pass gives it
    // to the others when they're back.
    for (const [key, p] of pending) if (p.acks.size) pending.delete(key)
    emitStatus()
  }

  // ── healing: compare with whichever replica answers, then fix both sides ───
  /** The same order as wins(), against a bucket line [t, start of sig, moderation]. */
  const newer = (e, [t, s, m]) => ((e.m ? 1 : 0) !== m ? !m : e.t !== t ? e.t > t : e.sig.slice(0, 16) > s)
  async function heal() {
    for (const c of data.keys()) {
      // One request, so the comparison and the answer are the same replica's.
      const { id, off, have } = await call(`compare?c=${c}&d=${digest(data.get(c)).join('')}`)
      if (!off.length) continue
      const send = []
      const inOff = new Set(off)
      for (const [i, e] of data.get(c)) {
        if (!inOff.has(bucketOf(i)) || refusedSigs.has(e.sig)) continue
        const h = have[i]
        if (!h || newer(e, h)) send.push(e)
      }
      // Until it lands on that replica (one in three does). The others ignore
      // what they already have.
      for (const g of chunks(send)) {
        for (let n = 0; n < 10; n++) {
          const r = await post(g)
          const bad = refuse(g, r)
          if (r.id === id || bad.size === g.length) break
        }
      }
      const lack = Object.entries(have).some(([i, [t, s, m]]) => {
        const e = data.get(c).get(i)
        return !e || (s !== e.sig.slice(0, 16) && !newer(e, [t, s, m]))
      })
      if (lack && seen.get(id)) seen.get(id).seq = 0 // read that replica from the start
    }
  }

  // ── the loop ───────────────────────────────────────────────────────────────
  const hidden = () => typeof document !== 'undefined' && document.hidden
  async function pull(path) {
    for (let i = 0; ; i++) {
      const r = await call(`${path}?c=${[...data.keys()].join(',')}&cur=${cur()}`, undefined, waitMs + 1000)
      await accept(r.entries)
      took(r)
      if (!r.more || i > 200) return r
      path = 'pull'
    }
  }
  async function loop() {
    let lastHeal = 0
    while (!closed) {
      try {
        if (pending.size) await flush()
        if (clock() - lastHeal > (hidden() ? 120_000 : 20_000)) {
          lastHeal = clock()
          await heal()
          forget()
        }
        const r = await pull(hidden() ? 'pull' : 'wait')
        emitStatus()
        await sleep(hidden() ? 30_000 : r.busy ? 3000 : 50)
      } catch {
        emitStatus()
        await sleep(Math.min(1000 * 2 ** Math.min(fails, 5), 30_000) * (0.7 + Math.random() * 0.6))
      }
    }
  }

  // ── start: the local copy first, so the page has something before the network ──
  for (const e of await backend.all()) if (e && data.has(e.c)) mergeLocal([e])
  if (tabs) tabs.onmessage = (m) => keep(mergeLocal(m.data.filter((e) => data.has(e.c))))
  if (typeof addEventListener === 'function') addEventListener('online', () => flush().catch(() => {}))

  // Ask a replica for the time before the first write: a device whose clock
  // runs an hour fast would otherwise sign entries from the future.
  const timed = call('info', undefined, 3000).catch(() => {})
  let last = 0
  async function write(c, k, v, extra = {}) {
    if (!data.has(c)) throw new Error(`no collection "${c}"`)
    await Promise.race([timed, sleep(1500)])
    // Strictly later than this browser's last write and than what it replaces,
    // so an edit always beats the version it edits.
    const o = extra.o
    const e0 = { c, k, v: v === undefined ? null : v, t: 0, by: me.pub, ...extra }
    const id = idOf(modes[c], { ...e0, o })
    const had = data.get(c).get(id)
    e0.t = last = Math.max(now(), last + 1, had && !had.m ? had.t + 1 : 0)
    const bad = badShape({ ...e0, sig: 'x'.repeat(86) }, now() + LIMITS.ahead)
    if (bad) throw new Error(bad)
    const e = { ...e0, sig: b64u.enc(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, me.sign, signedBytes(app, e0))) }
    const changed = mergeLocal([e])
    if (!changed.length) throw new Error('a moderator removed this entry')
    pending.set(`${c} ${id}`, { e, acks: new Set() })
    await keep(changed)
    tabs?.postMessage([e])
    emitStatus()
    const saved = flush().then(
      async () => {
        if (pending.has(`${c} ${id}`)) await flush()
        const why = refusedSigs.get(e.sig)
        if (why) throw new Error(why)
        return { replicas: savedOn(c, id) ?? 0 }
      },
    ).catch((err) => {
      if (refusedSigs.has(e.sig)) throw err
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
    get: (c, k, by = me.pub) => data.get(c).get(modes[c] === 'own' ? `${by}/${k}` : k)?.v ?? undefined,
    put: (c, k, v) => write(c, k, v),
    remove: (c, k) => write(c, k, null),
    /** For the app's own admins: removes someone else's entry for good. */
    moderate: (c, owner, k) => write(c, k, null, { m: true, o: owner }),
    subscribe: (c, fn) => {
      subs.get(c).add(fn)
      fn(list(c))
      return () => subs.get(c).delete(fn)
    },
    onStatus: (fn) => {
      statusSubs.add(fn)
      fn(status())
      return () => statusSubs.delete(fn)
    },
    status,
    sync: async () => {
      if (pending.size) await flush()
      await heal()
      await pull('pull')
    },
    close: () => {
      closed = true
      tabs?.close()
    },
  }
}
