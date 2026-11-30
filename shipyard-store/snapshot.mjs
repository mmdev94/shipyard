// Shipyard Store — carries the data across a redeploy. Run just before one:
//
//   node shipyard-store/snapshot.mjs take https://yourapp.ms.computer store-snapshot.json
//   node shipyard-store/snapshot.mjs give https://yourapp.ms.computer store-snapshot.json
//
// "take" reads the running app; "give" sends a snapshot back to one. A deploy
// takes one into the image, then takes another just before the old version
// goes down and gives it to the new one, so writes made meanwhile come along.
//
// Asks the running replicas for everything they hold, merges it, checks every
// signature (a replica runs on someone else's machine) and writes one file
// that server.mjs loads when the new version starts. If the running app can't
// be read it exits with an error, so a deploy never quietly drops data; an app
// that isn't running yet (a first deploy) is fine and writes nothing.

import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { LIMITS, badShape, idOf, verify, wins } from './core.mjs'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export async function takeSnapshot(site, { base = '/_store', replicas = 3, maxPasses = 24, fetch: f = fetch, pause = 250, log = console.log } = {}) {
  const root = site.replace(/\/+$/, '') + base
  const get = async (path) => {
    let last
    for (let i = 0; i < 5; i++) {
      try {
        const r = await f(`${root}/${path}`, { signal: AbortSignal.timeout(15_000) })
        if (r.ok) return await r.json()
        last = Object.assign(new Error(`${root}/${path} answered ${r.status}`), { status: r.status })
        if (r.status === 404 || r.status === 421) break
      } catch (e) {
        last = e
        if (e instanceof SyntaxError) break
      }
      await sleep(pause * 2 ** i)
    }
    throw last
  }
  let info
  try {
    info = await get('info')
  } catch (e) {
    // 421/503: ms.computer says no app is running there. 404: the running
    // version doesn't have the store yet.
    if ([404, 421, 503].includes(e.status)) return { entries: [], none: e.status }
    if (e instanceof SyntaxError) return { entries: [], none: 200 } // an app that answers every path with a page
    throw e
  }
  if (!info?.app || !info.collections) return { entries: [], none: 404 } // something else answers here (a page for every path)
  const modes = Object.fromEntries(Object.entries(info.collections).map(([c, x]) => [c, x.mode]))
  const all = new Map()
  const ids = new Map()
  let refused = 0
  let quiet = 0
  for (let pass = 0; pass < maxPasses; pass++) {
    let news = 0
    let after = ''
    for (let n = 0; n < 1000; n++) {
      const r = await get(`export?after=${encodeURIComponent(after)}`)
      ids.set(r.id, (ids.get(r.id) ?? 0) + 1)
      for (const e of r.entries) {
        if (!modes[e?.c] || badShape(e, Date.now())) continue
        const key = `${e.c}/${idOf(modes[e.c], e)}`
        const had = all.get(key)
        if (had && !wins(e, had)) continue
        if (!(await verify(info.app, e))) {
          refused++
          continue
        }
        all.set(key, e)
        news++
      }
      if (r.next === null) break
      after = r.next
    }
    quiet = news ? 0 : quiet + 1
    if (ids.size >= replicas && quiet >= 2) break
    await sleep(pause)
  }
  log(`Read ${all.size} entries from ${ids.size} replica${ids.size === 1 ? '' : 's'}${refused ? `; left out ${refused} with a bad signature` : ''}.`)
  return { app: info.app, at: new Date().toISOString(), replicas: ids.size, entries: [...all.values()] }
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
        const j = r.ok ? await r.json() : null
        if (!j?.id || j.refused?.some((x) => x.retry)) await sleep(pause * 4)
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

if (process.argv[1] && import.meta.url === new URL('file://' + realpathSync(process.argv[1])).href) {
  const [what, site, out = 'store-snapshot.json', already] = process.argv.slice(2)
  if (!/^(take|give)$/.test(what ?? '') || !/^https?:\/\//.test(site ?? '')) {
    console.error('usage: node shipyard-store/snapshot.mjs take|give https://yourapp.ms.computer [store-snapshot.json] [a snapshot the app already has]')
    process.exit(2)
  }
  try {
    if (what === 'give') {
      const read = (p) => (p && existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : { entries: [] })
      const had = new Set(read(already).entries.map((e) => e.sig))
      const entries = read(out).entries.filter((e) => !had.has(e.sig))
      // four: the temporary copy and the three replicas
      if (entries.length) await giveSnapshot(site, { entries }, { replicas: 4, waitMs: 240_000 })
      else console.log('Nothing was written while this version was being built.')
      process.exit(0)
    }
    const snap = await takeSnapshot(site)
    if (snap.none) {
      console.log(`Nothing to carry over: ${site} answered ${snap.none} (no store is running there yet).`)
      if (existsSync(out)) console.log(`Keeping the ${out} that’s already here (${JSON.parse(readFileSync(out, 'utf8')).entries?.length ?? 0} entries).`)
    } else writeFileSync(out, JSON.stringify(snap))
  } catch (e) {
    console.error(`Couldn’t ${what === 'give' ? 'give the data back' : 'read the running app’s data'}: ${e.message}`)
    process.exit(1)
  }
}
