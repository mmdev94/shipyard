// Shipyard Store — carries the data across a redeploy.
//
//   node shipyard-store/snapshot.mjs take https://yourapp.ms.computer out.json --config store.config.json [--backup saved.json]
//   node shipyard-store/snapshot.mjs keep https://yourapp.ms.computer out.json --config store.config.json [--backup saved.json]
//   node shipyard-store/snapshot.mjs give https://yourapp.ms.computer out.json
//
// "take" reads everything the running replicas hold, checks every signature (a
// replica runs on someone else's machine), merges it with the last saved copy
// and writes one file, which server.mjs loads when the new version starts.
// "give" sends a snapshot to a running app. "keep" takes one, and gives the
// replicas what they lack: run on a schedule, it repairs and backs up an app
// nobody is visiting.
//
// take's exit codes: 0 done; 3 the app isn't running, so the saved copy (if
// any) was used; 1 the app is running but couldn't be read — stop the deploy.

import { webcrypto } from 'node:crypto'
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { b64u, LIMITS, REPLICA, badShape, clean, idOf, lowS, signedBytes, verify, wins } from './core.mjs'

globalThis.crypto ??= webcrypto // Node 18

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const MB = 1024 * 1024

/** If checking signatures doesn't work here, nothing would be carried over: better to stop. */
async function selfTest() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const e = { c: 'a', k: 'a', v: 1, t: 1, by: b64u.enc(await crypto.subtle.exportKey('raw', pair.publicKey)) }
  e.sig = b64u.enc(lowS(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, signedBytes('a', e))))
  if (!(await verify('a', e))) throw new Error('this Node version can’t check signatures')
}

/** Reads a JSON answer, with a cap: a replica may send anything. */
async function readJson(r, cap = 24 * MB) {
  const parts = []
  let n = 0
  for await (const d of r.body ?? []) {
    n += d.length
    if (n > cap) throw new Error('the answer is too large')
    parts.push(d)
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8'))
}

/**
 * Everything a running app holds. `none` says it isn't running (or has no
 * store): that takes every one of several answers, so one replica can't claim
 * it. Throws when the app is there but can't be read.
 */
export async function takeSnapshot(site, { app, modes, backup = null, base = '/_store', replicas = 3, fetch: f = fetch, pause = 250, budgetMs = 240_000, offline = false, log = console.log }) {
  await selfTest()
  const root = site.replace(/\/+$/, '') + base
  const until = Date.now() + budgetMs
  const all = new Map()
  let refused = 0
  let bytes = 0
  /** signature → the replicas that hold it */
  const holders = new Map()
  async function add(list, from = null) {
    for (const raw of Array.isArray(list) ? list.slice(0, 100_000) : []) {
      if (badShape(raw, Date.now())) continue
      const e = clean(raw)
      const mode = Object.hasOwn(modes, e.c) ? modes[e.c] : null
      if (!mode) continue
      const key = `${e.c}/${idOf(mode, e)}`
      const had = all.get(key)
      if (from && had?.sig === e.sig) holders.set(e.sig, (holders.get(e.sig) ?? new Set()).add(from))
      if (had && !wins(e, had)) continue
      if (!(await verify(app, e))) {
        refused++
        continue
      }
      const size = JSON.stringify(e).length - (had ? JSON.stringify(had).length : 0)
      if (bytes + size > 48 * MB) continue
      bytes += size
      all.set(key, e)
      if (from) holders.set(e.sig, (holders.get(e.sig) ?? new Set()).add(from))
    }
  }
  if (backup && backup.app === app) await add(backup.entries)
  const saved = all.size
  const result = (extra) => ({ app, at: new Date().toISOString(), entries: [...all.values()], saved, ...extra })
  if (offline) return result({ replicas: 0 })
  const get = async (path) => {
    const r = await f(`${root}/${path}`, { signal: AbortSignal.timeout(15_000) })
    if (!r.ok) throw Object.assign(new Error(`${root}/${path.split('?')[0]} answered ${r.status}`), { status: r.status })
    const j = await readJson(r)
    if (!REPLICA.test(j?.id ?? '')) throw new SyntaxError('not a store')
    return j
  }

  // Is the store there? Ask until one answer says yes, or all of them say no.
  let size = 0
  let others = null
  const ids = new Set()
  const gone = []
  let last = null
  for (let i = 0; i < 24 && ids.size < replicas; i++) {
    try {
      const info = await get('info')
      if (info.app === app) {
        ids.add(info.id)
        size = Math.max(size, Number(info.bytes) || 0)
      } else others = info.app
    } catch (e) {
      last = e
      if ([404, 421, 503].includes(e.status) || e instanceof SyntaxError) gone.push(e.status ?? 200)
    }
    if (!ids.size && i >= 11 && (gone.length === i + 1 || i >= 17)) break
    // A moment of 503 (a blip on ms.computer) isn't "not running": keep asking for about half a minute.
    if (i > 2) await sleep(ids.size || !gone.length ? pause : pause * 8)
  }
  if (!ids.size) {
    if (others) throw new Error(`the running app calls its store “${String(others).slice(0, 40)}”, but store.config.json says “${app}”. Keep the name, or the data can’t come along`)
    if (gone.length >= 12 && (!last || [404, 421, 503].includes(last.status) || last instanceof SyntaxError)) return result({ none: gone.at(-1), replicas: 0 })
    throw last ?? new Error('no answer')
  }

  // Every entry is in the same one of n parts on every replica; each part is
  // read until every replica has answered for it. A bad answer is skipped.
  const n = Math.min(256, Math.max(1, Math.ceil(Math.min(size, 64 * MB) / MB)))
  const reached = new Set()
  let thin = 0
  for (let part = 0; part < n; part++) {
    const from = new Set()
    let quiet = 0
    for (let tries = 0; from.size < replicas && tries < 60 && quiet < 18; tries++) {
      if (Date.now() > until) throw new Error('reading the app’s data took too long')
      try {
        const r = await get(`export?part=${part}/${n}`)
        if (r.app !== app || r.tooBig || !Array.isArray(r.entries)) throw new Error('not an export')
        quiet = from.has(r.id) ? quiet + 1 : 0
        if (from.has(r.id)) continue
        await add(r.entries, r.id)
        from.add(r.id)
        reached.add(r.id)
      } catch (e) {
        last = e
        quiet++
        await sleep(pause)
      }
    }
    if (!from.size) throw last ?? new Error('no answer')
    if (from.size < Math.min(replicas, ids.size)) thin++
  }
  log(`Read ${all.size} entries from ${reached.size} replica${reached.size === 1 ? '' : 's'}${refused ? `; left out ${refused} with a bad signature` : ''}${thin ? `; ${thin} of ${n} parts came from fewer replicas than are running` : ''}.`)
  const snap = result({ replicas: reached.size, refused })
  // what some running replica lacks; not part of the file
  Object.defineProperty(snap, 'missing', { value: snap.entries.filter((e) => (holders.get(e.sig)?.size ?? 0) < Math.max(reached.size, ids.size)), enumerable: false })
  return snap
}

/** Sends entries to every replica of a running app: until each distinct one seen has taken them all. */
export async function giveSnapshot(site, snap, { base = '/_store', replicas = 3, maxTries = 40, waitMs = 0, fetch: f = fetch, pause = 250, log = console.log } = {}) {
  const url = site.replace(/\/+$/, '') + base + '/push'
  let given = 0
  const reached = new Map()
  const until = Date.now() + waitMs
  for (let i = 0; i < snap.entries.length; ) {
    const group = []
    let size = 0
    while (i < snap.entries.length && group.length < 200) {
      size += JSON.stringify(snap.entries[i]).length * 3
      if (group.length && size > LIMITS.pushBytes - 4096) break
      group.push(snap.entries[i++])
    }
    const acked = new Set()
    let quiet = 0
    // A new version answers from one temporary copy first and from its replicas
    // a little later, so with waitMs this keeps going until they've shown up.
    for (let n = 0; acked.size < replicas && (Date.now() < until || (n < maxTries && quiet < 12)); n++) {
      try {
        const r = await f(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ entries: group }), signal: AbortSignal.timeout(15_000) })
        const j = r.ok ? await readJson(r, MB) : null
        if (!REPLICA.test(j?.id ?? '') || j.refused?.some((x) => x.retry)) await sleep(pause * 4)
        else {
          quiet = acked.has(j.id) ? quiet + 1 : 0
          acked.add(j.id)
          if (quiet > 6) await sleep(pause * 8)
          continue
        }
      } catch {
        await sleep(pause * 4)
      }
    }
    acked.forEach((id) => reached.set(id, (reached.get(id) ?? 0) + group.length))
    if (!acked.size) throw new Error('the new version didn’t take the data')
    given += group.length
  }
  log(`Gave ${given} entries to ${reached.size} replica${reached.size === 1 ? '' : 's'}.`)
  return { given, replicas: reached.size }
}

const readFile = (p) => {
  try {
    const x = p && existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null
    return Array.isArray(x?.entries) ? x : null
  } catch {
    return null
  }
}

const readModes = (path) => {
  const c = JSON.parse(readFileSync(path, 'utf8'))
  return { app: c.app, modes: Object.fromEntries(Object.entries(c.collections).map(([k, m]) => [k, m?.mode ?? m])) }
}

async function cli(args) {
  const flag = (name) => {
    const i = args.indexOf(name)
    return i < 0 ? null : args.splice(i, 2)[1]
  }
  const config = flag('--config') ?? 'store.config.json'
  const backup = readFile(flag('--backup'))
  const baked = readFile(flag('--baked'))
  const [what, site, out] = args
  if (what === 'check' && site && out) {
    // A saved copy on its own: keep what's properly signed.
    try {
      const { app, modes } = readModes(config)
      const snap = await takeSnapshot('https://offline.invalid', { app, modes, backup: readFile(site), offline: true })
      writeFileSync(out, JSON.stringify(snap))
      console.log(`${snap.entries.length} entries in the saved copy.`)
      return 0
    } catch (e) {
      console.error(e.message)
      return 1
    }
  }
  if (!/^(take|give|keep)$/.test(what ?? '') || !/^https?:\/\//.test(site ?? '') || !out) {
    console.error('usage: node shipyard-store/snapshot.mjs take|keep|give https://yourapp.ms.computer file.json [--config store.config.json] [--backup saved.json]')
    return 2
  }
  try {
    if (what === 'take' || what === 'keep') {
      const snap = await takeSnapshot(site, { ...readModes(config), backup })
      writeFileSync(out, JSON.stringify(snap))
      if (!snap.none) {
        if (what === 'keep' && snap.missing.length) {
          console.log(`A replica lacks ${snap.missing.length} of them.`)
          // the copy is what matters most: it's saved whether or not this works
          await giveSnapshot(site, { entries: snap.missing }).catch((e) => console.log(`Couldn’t give them back this time: ${e.message}.`))
        }
        return 0
      }
      console.log(`The app isn’t running (it answered ${snap.none}). ${snap.saved ? `Using the copy saved by an earlier deploy: ${snap.saved} entries.` : 'There’s no saved copy of its data.'}`)
      return 3
    }
    const snap = readFile(out)
    if (!snap) {
      console.log(`No ${out} to give.`)
      return 0
    }
    // Skip it when the new version says it started with all of this.
    const had = new Set((baked?.entries ?? []).map((e) => e.sig))
    if (snap.entries.every((e) => had.has(e.sig))) {
      const info = await fetch(`${site.replace(/\/+$/, '')}/_store/info`, { signal: AbortSignal.timeout(15_000) }).then((r) => r.json()).catch(() => null)
      if (info?.fromSnapshot >= snap.entries.length) {
        console.log(`The new version started with all ${snap.entries.length} entries, and nothing was written while it was built.`)
        return 0
      }
    }
    // four: the temporary copy and the three replicas
    await giveSnapshot(site, snap, { replicas: 4, waitMs: 240_000 })
    return 0
  } catch (e) {
    console.error(`Couldn’t ${what === 'give' ? 'give the data back' : 'read the running app’s data'}: ${e.message}`)
    return 1
  }
}

let main = false
try {
  main = realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
} catch {
  // imported
}
if (main) process.exit(await cli(process.argv.slice(2)))
