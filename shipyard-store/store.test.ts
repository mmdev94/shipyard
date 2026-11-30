import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'node:test'
// @ts-expect-error plain JavaScript on purpose: it's copied into apps as is
import { createStore } from './server.mjs'
// @ts-expect-error plain JavaScript
import { memoryBackend, openStore } from './client.mjs'
// @ts-expect-error plain JavaScript
import { giveSnapshot, takeSnapshot } from './snapshot.mjs'
// @ts-expect-error plain JavaScript
import { staticSite } from './serve.mjs'
// @ts-expect-error plain JavaScript
import * as core from './core.mjs'

/* eslint-disable @typescript-eslint/no-explicit-any */
// Real HTTP servers standing in for ms.computer: three replicas that share
// nothing, and a fetch that lands on a random one of them.
const CFG = { app: 'demo', collections: { notes: { mode: 'own' }, board: { mode: 'shared' } }, holdMs: 400 }
const MODES = { notes: 'own', board: 'shared' }
const open: { servers: Server[]; clients: any[] } = { servers: [], clients: [] }
afterEach(() => {
  open.clients.splice(0).forEach((c) => c.close())
  open.servers.splice(0).forEach((s) => (s.closeAllConnections(), s.close()))
})

async function replica(cfg: any = {}) {
  const store = createStore({ ...CFG, snapshot: null, ...cfg })
  const server = createServer(async (req, res) => {
    if (await store.handle(req, res)) return
    res.writeHead(404).end('not here')
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  open.servers.push(server)
  return { store, server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }
}
type Replica = Awaited<ReturnType<typeof replica>>
async function cluster(n = 3, cfg: any = {}) {
  const reps: Replica[] = []
  for (let i = 0; i < n; i++) reps.push(await replica(cfg))
  return reps
}
const route = (reps: Replica[]) => (path: string, init?: any) => {
  if (!reps.length) return Promise.reject(new Error('offline'))
  return fetch(reps[Math.floor(Math.random() * reps.length)].url + path.replace(/^https?:\/\/[^/]+/, ''), init)
}
async function client(reps: Replica[], over: any = {}) {
  const c = await openStore({ app: 'demo', collections: MODES, fetch: route(reps), backend: memoryBackend(), live: false, ...over })
  open.clients.push(c)
  return c
}
const texts = (c: any, col = 'notes') => c.list(col).map((x: any) => x.value.text ?? x.value).sort()
const held = (r: Replica, col = 'notes') => [...r.store.data.get(col).values()].filter((x: any) => x.e.v !== null).map((x: any) => x.e.v.text ?? x.e.v).sort()
async function until(ok: () => boolean, ms = 5000) {
  const t = Date.now()
  while (!ok()) {
    if (Date.now() - t > ms) assert.fail('timed out waiting')
    await new Promise((r) => setTimeout(r, 20))
  }
}
async function syncAll(cs: any[], n = 12) {
  for (let i = 0; i < n; i++) for (const c of cs) await c.sync()
}

test('a write reaches all three replicas, and another browser reads it', async () => {
  const reps = await cluster()
  const a = await client(reps)
  const w = await a.put('notes', 'hello', { text: 'hi' })
  assert.deepEqual(await w.saved, { replicas: 3 })
  for (const r of reps) assert.deepEqual(held(r), ['hi'])
  const b = await client(reps)
  await b.sync()
  assert.deepEqual(texts(b), ['hi'])
  assert.equal(b.list('notes')[0].mine, false)
})

test('the newest edit wins, everywhere, in any order', async () => {
  const reps = await cluster()
  const a = await client(reps)
  await (await a.put('notes', 'k', { text: 'one' })).saved
  await (await a.put('notes', 'k', { text: 'two' })).saved
  for (const r of reps) assert.deepEqual(held(r), ['two'])
  // The same two entries merged in the other order give the same answer.
  const r2 = await replica()
  const entries = [...reps[0].store.data.get('notes').values()].map((x: any) => x.e)
  entries.forEach((e: any) => r2.store.merge(e))
  assert.deepEqual(held(r2), ['two'])
})

test('two people editing one shared key at once end up agreeing', async () => {
  const reps = await cluster()
  const [a, b] = [await client(reps), await client(reps)]
  await Promise.all([a.put('board', 'title', 'from a'), b.put('board', 'title', 'from b')])
  await syncAll([a, b])
  assert.equal(a.list('board')[0].value, b.list('board')[0].value)
  for (const r of reps) assert.deepEqual(held(r, 'board'), texts(a, 'board'))
})

test('in an "own" collection nobody can change or fake someone else’s entry', async () => {
  const reps = await cluster(1)
  const [a, b] = [await client(reps, { replicas: 1 }), await client(reps, { replicas: 1 })]
  await (await a.put('notes', 'k', { text: 'mine' })).saved
  await (await b.put('notes', 'k', { text: 'theirs' })).saved
  assert.deepEqual(held(reps[0]), ['mine', 'theirs'])
  const e = { ...[...reps[0].store.data.get('notes').values()][0].e, v: { text: 'forged' } }
  const r = await fetch(reps[0].url + '/_store/push', { method: 'POST', body: JSON.stringify({ entries: [{ ...e, t: e.t + 1 }, { ...e, o: 'x', m: true }] }) })
  const j: any = await r.json()
  assert.equal(j.changed, 0)
  assert.deepEqual(j.refused.map((x: any) => x.why), ['the signature doesn’t match', 'not allowed'])
})

test('a browser ignores an entry a replica made up', async () => {
  const reps = await cluster(1)
  const a = await client(reps, { replicas: 1 })
  await (await a.put('notes', 'k', { text: 'real' })).saved
  const real = [...reps[0].store.data.get('notes').values()][0].e
  reps[0].store.merge({ ...real, v: { text: 'fake' }, t: real.t + 1 })
  reps[0].store.merge({ ...real, k: 'other', v: { text: 'fake' } })
  const b = await client(reps, { replicas: 1 })
  await b.sync()
  assert.deepEqual(texts(b), [])
  await syncAll([a], 2)
  assert.deepEqual(texts(a), ['real'])
})

test('a replica that dies is refilled by a visitor who only ever read', async () => {
  const reps = await cluster()
  const a = await client(reps)
  await (await a.put('notes', 'k', { text: 'kept' })).saved
  const reader = await client(reps)
  await reader.sync()
  a.close()
  reps.splice(1, 1, await replica()) // a fresh, empty one takes its place
  assert.deepEqual(held(reps[1]), [])
  for (let i = 0; i < 40 && !held(reps[1]).length; i++) await reader.sync()
  assert.deepEqual(held(reps[1]), ['kept'])
})

test('all three replicas die: any one visitor brings everything back', async () => {
  const reps = await cluster()
  const a = await client(reps)
  for (let i = 0; i < 5; i++) await (await a.put('notes', `k${i}`, { text: `n${i}` })).saved
  const reader = await client(reps)
  await reader.sync()
  a.close()
  reps.splice(0, 3, ...(await cluster()))
  for (let i = 0; i < 60 && reps.some((r) => held(r).length < 5); i++) await reader.sync()
  for (const r of reps) assert.deepEqual(held(r), ['n0', 'n1', 'n2', 'n3', 'n4'])
})

test('offline writes wait and go out later', async () => {
  const reps = await cluster()
  const net: Replica[] = []
  const a = await client(net)
  const w = await a.put('notes', 'k', { text: 'later' })
  assert.deepEqual(await w.saved, { replicas: 0, queued: true })
  assert.equal(a.status().pending, 1)
  assert.deepEqual(texts(a), ['later'])
  net.push(...reps)
  await a.sync()
  assert.equal(a.status().pending, 0)
  for (const r of reps) assert.deepEqual(held(r), ['later'])
})

test('a write made offline survives closing the page', async () => {
  const reps = await cluster()
  const backend = memoryBackend()
  const a = await client([], { backend })
  await (await a.put('notes', 'k', { text: 'kept' })).saved
  a.close()
  const again = await client(reps, { backend })
  assert.equal(again.me, a.me)
  await syncAll([again])
  assert.deepEqual(held(reps[0]), ['kept'])
})

test('a deleted entry stays deleted, even if someone’s old copy comes back', async () => {
  const reps = await cluster()
  const a = await client(reps)
  await (await a.put('notes', 'k', { text: 'oops' })).saved
  const net = [...reps]
  const old = await client(net)
  await old.sync()
  net.length = 0 // goes offline holding the old copy
  await (await a.remove('notes', 'k')).saved
  net.push(...reps)
  await syncAll([old, a])
  assert.deepEqual(texts(old), [])
  for (const r of reps) assert.deepEqual(held(r), [])
})

test('an admin removes an entry for good; the author can’t bring it back', async () => {
  const backend = memoryBackend()
  const pre = await openStore({ app: 'demo', collections: MODES, backend, live: false, fetch: () => Promise.reject(new Error('x')) })
  const admins = [pre.me]
  const reps = await cluster(3, { admins })
  const [a, boss] = [await client(reps, { admins }), await client(reps, { backend, admins })]
  await (await a.put('notes', 'spam', { text: 'buy' })).saved
  await boss.sync()
  await (await boss.moderate('notes', a.me, 'spam')).saved
  for (const r of reps) assert.deepEqual(held(r), [])
  await syncAll([a])
  await assert.rejects(a.put('notes', 'spam', { text: 'again' }), /moderator/)
  const other = await client(reps, { admins })
  await assert.rejects((await other.moderate('notes', a.me, 'spam2')).saved, /not allowed/)
})

test('a held request answers as soon as someone writes', async () => {
  const reps = await cluster(3, { holdMs: 8000 })
  const reader = await client(reps, { live: true })
  const got: number[] = []
  reader.subscribe('notes', (l: any[]) => l.length && got.push(Date.now()))
  await until(() => reader.status().online)
  await new Promise((r) => setTimeout(r, 400)) // now inside a held request
  const a = await client(reps)
  const t = Date.now()
  await a.put('notes', 'k', { text: 'now' })
  await until(() => got.length > 0)
  assert.ok(got[0] - t < 1500, `took ${got[0] - t} ms`)
})

test('a redeploy: the snapshot carries everything into new, empty servers', async () => {
  const reps = await cluster()
  const a = await client(reps)
  for (let i = 0; i < 30; i++) await a.put('notes', `k${i}`, { text: `n${i}` })
  await a.put('board', 'title', 'Our board')
  await (await a.remove('notes', 'k3')).saved
  // One more that reached only one replica before the deploy.
  const b = await client([reps[2]], { replicas: 1 })
  await (await b.put('notes', 'late', { text: 'late' })).saved
  const snap = await takeSnapshot('https://x', { fetch: route(reps), pause: 1, log: () => {} })
  assert.equal(snap.replicas, 3)
  assert.equal(snap.entries.length, 32)
  const file = join(mkdtempSync(join(tmpdir(), 'store-')), 'snap.json')
  writeFileSync(file, JSON.stringify(snap))
  const fresh = await cluster(3, { snapshot: file })
  for (const r of fresh) {
    assert.equal(held(r).length, 30)
    assert.deepEqual(held(r, 'board'), ['Our board'])
    assert.ok(held(r).includes('late') && !held(r).includes('n3'))
  }
})

test('a snapshot leaves out what a replica made up', async () => {
  const reps = await cluster()
  const a = await client(reps)
  await (await a.put('notes', 'k', { text: 'real' })).saved
  const real = [...reps[0].store.data.get('notes').values()][0].e
  reps[0].store.merge({ ...real, v: { text: 'fake' }, t: real.t + 5 })
  const snap = await takeSnapshot('https://x', { fetch: route(reps), pause: 1, log: () => {} })
  assert.deepEqual(snap.entries.map((e: any) => e.v.text), ['real'])
})

test('writes made while a deploy builds come along: the last snapshot is given to the new version', async () => {
  const old = await cluster()
  const a = await client(old)
  await (await a.put('notes', 'k', { text: 'mid-build' })).saved
  const snap = await takeSnapshot('https://x', { fetch: route(old), pause: 1, log: () => {} })
  const fresh = await cluster()
  assert.deepEqual(await giveSnapshot('https://x', snap, { fetch: route(fresh), pause: 1, log: () => {} }), { given: 1, replicas: 3 })
  for (const r of fresh) assert.deepEqual(held(r), ['mid-build'])
  await assert.rejects(giveSnapshot('https://x', snap, { fetch: async () => new Response('', { status: 502 }), pause: 0, log: () => {} }), /didn’t take/)
})

test('a static site is served like ms.computer does, with the store beside it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'site-'))
  writeFileSync(join(dir, 'index.html'), 'home')
  writeFileSync(join(dir, 'docs.html'), 'docs')
  writeFileSync(join(dir, '404.html'), 'nope')
  writeFileSync(join(dir, '.env'), 'secret')
  const site = staticSite(dir)
  const server = createServer(site)
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  open.servers.push(server)
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const get = async (p: string) => {
    const r = await fetch(url + p)
    return [r.status, await r.text()]
  }
  assert.deepEqual(await get('/'), [200, 'home'])
  assert.deepEqual(await get('/docs'), [200, 'docs'])
  assert.deepEqual(await get('/missing'), [404, 'nope'])
  assert.deepEqual(await get('/.env'), [404, 'nope'])
  assert.deepEqual(await get('/..%2f..%2fetc/passwd'), [404, 'nope'])
})

test('a health check that half-closes its request still gets the page', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'site-'))
  mkdirSync(join(dir, 'public'))
  writeFileSync(join(dir, 'public/index.html'), 'x'.repeat(50_000))
  writeFileSync(join(dir, 'store.config.json'), '{"app":"t","collections":{"a":"own"}}')
  const child = spawn(process.execPath, [new URL('./serve.mjs', import.meta.url).pathname], { cwd: dir, env: { ...process.env, PORT: '18731' } })
  try {
    await new Promise((r) => child.stdout.once('data', r))
    const got = await new Promise<number>((ok, no) => {
      let n = 0
      const s = connect({ port: 18731, host: '127.0.0.1', allowHalfOpen: true }, () => s.end('GET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n'))
      s.on('data', (d) => (n += d.length)).on('end', () => ok(n)).on('error', no)
    })
    assert.ok(got > 50_000, `got ${got} bytes`)
  } finally {
    child.kill()
  }
})

test('a snapshot: nothing running is fine, an unreadable app is an error', async () => {
  const answer = (status: number) => async () => new Response('no', { status })
  assert.equal((await takeSnapshot('https://x', { fetch: answer(503), pause: 1 })).none, 503)
  assert.equal((await takeSnapshot('https://x', { fetch: answer(421), pause: 1 })).none, 421)
  assert.equal((await takeSnapshot('https://x', { fetch: async () => new Response('<h1>hi</h1>'), pause: 1 })).none, 200)
  await assert.rejects(takeSnapshot('https://x', { fetch: answer(502), pause: 1 }), /502/)
  await assert.rejects(takeSnapshot('https://x', { fetch: async () => Promise.reject(new Error('network')), pause: 1 }), /network/)
})

test('limits: too big, future dates, unknown collections, too many writes, a full store', async () => {
  const [r] = await cluster(1, { burst: 5, perIpPerMinute: 1 })
  const a = await client([r], { replicas: 1 })
  await assert.rejects(a.put('notes', 'k', 'x'.repeat(17 * 1024)), /over/)
  await assert.rejects(a.put('notes', 'bad key!', 1), /bad key/)
  await assert.rejects(a.put('nope', 'k', 1), /no collection/)
  const far = await client([r], { replicas: 1, clock: () => Date.now() + 3_600_000 })
  assert.equal((await (await far.put('notes', 'k', 'on time')).saved).replicas, 1) // the server's time is used
  const ahead = { c: 'notes', k: 'k', v: 1, t: Date.now() + 90_000, by: 'x'.repeat(87), sig: 'y'.repeat(86) }
  const j: any = await (await fetch(r.url + '/_store/push', { method: 'POST', body: JSON.stringify({ entries: [ahead] }) })).json()
  assert.deepEqual(j.refused, [{ i: 0, why: 'dated in the future', retry: true }])
  for (let i = 0; i < 8; i++) await a.put('notes', `k${i}`, i).then((x: any) => x.saved)
  assert.ok(a.status().pending > 0 && /too many/.test(a.status().error))
  const [full] = await cluster(1, { maxBytes: 900 })
  const b = await client([full], { replicas: 1 })
  for (let i = 0; i < 5; i++) await (await b.put('notes', `k${i}`, i)).saved
  assert.match(b.status().error ?? '', /full/)
  assert.ok(held(full).length >= 1 && held(full).length < 5)
})

test('chaos: random writes, deletes, dropped requests and dying replicas still end in agreement', async () => {
  const reps = await cluster()
  let drop = 0.3
  const flaky = (path: string, init?: any) => (Math.random() < drop ? Promise.reject(new Error('dropped')) : route(reps)(path, init))
  const cs = await Promise.all([...Array(6)].map(() => client(reps, { fetch: flaky })))
  const expect = new Map<string, number | null>()
  for (let n = 0; n < 150; n++) {
    const i = Math.floor(Math.random() * cs.length)
    const k = `k${Math.floor(Math.random() * 8)}`
    const v = Math.random() < 0.2 ? null : n
    await cs[i].put('notes', k, v)
    expect.set(`${i}/${k}`, v)
    await cs[i].put('board', k, v)
    if (n % 15 === 7) reps.splice(Math.floor(Math.random() * 3), 1, await replica())
    if (n === 75) reps.splice(0, 3, ...(await cluster()))
    if (n % 5 === 0) await cs[(i + 1) % 6].sync().catch(() => {})
  }
  drop = 0
  await syncAll(cs, 10)
  const want = [...expect.values()].filter((v) => v !== null).sort((a, b) => a! - b!)
  const view = (c: any, col: string) => JSON.stringify(c.list(col).map((x: any) => [x.id, x.value]).sort())
  for (const c of cs) {
    assert.deepEqual(c.list('notes').map((x: any) => x.value).sort((a: number, b: number) => a - b), want)
    assert.equal(view(c, 'board'), view(cs[0], 'board'))
  }
  for (const r of reps) assert.deepEqual((held(r) as number[]).sort((a, b) => a - b), want)
})

test('paging: more than one page of data comes through whole', async () => {
  const reps = await cluster(3, { pageBytes: 4000 })
  const a = await client(reps)
  for (let i = 0; i < 60; i++) void a.put('notes', `k${i}`, { text: 'x'.repeat(200) + i })
  await until(() => reps.every((r) => held(r).length === 60))
  const b = await client(reps)
  await b.sync()
  assert.equal(b.list('notes').length, 60)
})

test('the digest: the same entries give the same fingerprint, whatever the order', () => {
  const e = (k: string, t: number) => [`a/${k}`, { t, sig: `s${k}${t}` }] as const
  const one = new Map([e('x', 1), e('y', 2), e('z', 3)])
  const two = new Map([e('z', 3), e('x', 1), e('y', 2)])
  assert.deepEqual(core.digest(one), core.digest(two))
  assert.notDeepEqual(core.digest(one), core.digest(new Map([e('x', 1), e('y', 2), e('z', 4)])))
})

test('other paths are left to the app, and the browser files are served', async () => {
  const [r] = await cluster(1)
  assert.equal((await fetch(r.url + '/')).status, 404)
  assert.equal((await fetch(r.url + '/_storefront')).status, 404)
  const js = await fetch(r.url + '/_store/client.mjs')
  assert.equal(js.status, 200)
  assert.match(js.headers.get('content-type')!, /javascript/)
  assert.equal((await fetch(r.url + '/_store/server.mjs')).status, 404)
})
