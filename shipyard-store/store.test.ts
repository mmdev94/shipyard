import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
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
  const r = await fetch(reps[0].url + '/_store/push', { method: 'POST', body: JSON.stringify({ entries: [{ ...e, t: e.t + 1 }, { ...e, o: e.by, m: true }] }) })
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
  const snap = await takeSnapshot('https://x', { app: 'demo', modes: MODES, fetch: route(reps), pause: 1, log: () => {} })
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
  const snap = await takeSnapshot('https://x', { app: 'demo', modes: MODES, fetch: route(reps), pause: 1, log: () => {} })
  assert.deepEqual(snap.entries.map((e: any) => e.v.text), ['real'])
})

test('writes made while a deploy builds come along: the last snapshot is given to the new version', async () => {
  const old = await cluster()
  const a = await client(old)
  await (await a.put('notes', 'k', { text: 'mid-build' })).saved
  const snap = await takeSnapshot('https://x', { app: 'demo', modes: MODES, fetch: route(old), pause: 1, log: () => {} })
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

test('a single-page app: its own paths are the app, files and other requests are not', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'site-'))
  writeFileSync(join(dir, 'index.html'), 'app')
  writeFileSync(join(dir, '404.html'), 'nope')
  writeFileSync(join(dir, 'og.png'), 'png')
  const server = createServer(staticSite(dir, { singlePage: true }))
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  open.servers.push(server)
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const get = async (p: string, accept = 'text/html,application/xhtml+xml,*/*;q=0.8') => {
    const r = await fetch(url + p, { headers: { accept } })
    return [r.status, await r.text()]
  }
  assert.deepEqual(await get('/site/dead-drop-x1234'), [200, 'app'])
  assert.deepEqual(await get('/check/vercel/next.js'), [200, 'app'])
  assert.deepEqual(await get('/og.png'), [200, 'png'])
  assert.deepEqual(await get('/assets/gone.js', '*/*'), [404, 'nope'])
  assert.deepEqual(await get('/.env'), [404, 'nope'])
})

test('text is sent compressed, once made; the content is the same', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'site-'))
  const text = 'export const x = 1\n'.repeat(2000)
  writeFileSync(join(dir, 'a.js'), text)
  const server = createServer(staticSite(dir))
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  open.servers.push(server)
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/a.js`
  for (let i = 0; i < 2; i++) {
    const r = await fetch(url, { headers: { 'accept-encoding': 'gzip' } })
    assert.equal(r.headers.get('content-encoding'), 'gzip')
    assert.ok(Number(r.headers.get('content-length')) < text.length / 10)
    assert.equal(await r.text(), text)
  }
  const plain = await fetch(url, { headers: { 'accept-encoding': 'identity' } })
  assert.equal(plain.headers.get('content-encoding'), null)
  assert.equal(await plain.text(), text)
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
  const take = (f: any, over: any = {}) => takeSnapshot('https://x', { app: 'demo', modes: MODES, fetch: f, pause: 1, log: () => {}, ...over })
  const answer = (status: number) => async () => new Response('no', { status })
  assert.equal((await take(answer(503))).none, 503)
  assert.equal((await take(answer(421))).none, 421)
  assert.equal((await take(async () => new Response('<h1>hi</h1>'))).none, 200)
  await assert.rejects(take(answer(502)), /502/)
  await assert.rejects(take(async () => Promise.reject(new Error('network'))), /network/)
  // a few bad answers in a row aren't "not running"
  const reps = await cluster()
  const a = await client(reps)
  await (await a.put('notes', 'k', { text: 'kept' })).saved
  let n = 0
  const shaky = (p: string, i?: any) => (n++ < 6 ? Promise.resolve(new Response('', { status: 503 })) : route(reps)(p, i))
  assert.equal((await take(shaky)).entries.length, 1)
  // down, but an earlier deploy saved a copy
  const backup = await take(route(reps))
  assert.equal((await take(answer(503), { backup })).entries.length, 1)
  await assert.rejects(take(route(reps), { app: 'renamed' }), /calls its store “demo”/)
})

// ── one replica out of three is hostile ──────────────────────────────────────
/** A fetch where replica 0 answers whatever `evil` makes of it. */
const withEvil = (reps: Replica[], evil: (path: string, body: any, init?: any) => any) => async (path: string, init?: any) => {
  const i = Math.floor(Math.random() * reps.length)
  const p = path.replace(/^https?:\/\/[^/]+/, '')
  const res = await fetch(reps[i].url + p, init)
  if (i > 0) return res
  const out = evil(p, await res.json().catch(() => ({})), init)
  return out instanceof Response ? out : new Response(JSON.stringify(out))
}

test('hostile: a replica that refuses everything can’t stop a write', async () => {
  const reps = await cluster()
  const a = await client(reps, { fetch: withEvil(reps, (p, b, i) => (p.includes('push') ? { ...b, refused: JSON.parse(i.body).entries.map((_: any, n: number) => ({ i: n, why: 'no' })) } : b)) })
  for (let i = 0; i < 10; i++) assert.ok((await (await a.put('notes', `k${i}`, i)).saved).replicas >= 2)
  assert.equal(held(reps[1]).length, 10)
  assert.equal(held(reps[2]).length, 10)
})

test('hostile: a replica with a wild clock can’t move this one', async () => {
  for (const off of [3.15e11, -1.7e12]) {
    const reps = await cluster()
    const a = await client(reps, { fetch: withEvil(reps, (_p, b) => ({ ...b, now: Date.now() + off })) })
    for (let i = 0; i < 6; i++) await (await a.put('notes', `k${i}`, i)).saved
    for (const x of a.list('notes')) assert.ok(Math.abs(x.at - Date.now()) < 10_000)
    assert.equal(held(reps[1]).length, 6)
  }
})

test('hostile: made-up replica ids, junk fields and huge answers change nothing', async () => {
  const reps = await cluster()
  const a = await client(reps)
  await (await a.put('notes', 'k', { text: 'kept' })).saved
  const b = await client(reps, {
    fetch: withEvil(reps, (p, x) => ({ ...x, id: p.includes('pull') ? x.id : 'x'.repeat(3000), entries: x.entries?.map((e: any) => ({ ...e, junk: 'y'.repeat(700_000) })) })),
  })
  for (let i = 0; i < 20; i++) await b.sync().catch(() => {})
  assert.deepEqual(texts(b), ['kept'])
  reps.splice(0, 3, ...(await cluster()))
  for (let i = 0; i < 60; i++) await b.sync().catch(() => {})
  assert.deepEqual(held(reps[1]), ['kept'])
  assert.ok(!JSON.stringify([...reps[1].store.data.get('notes').values()][0].e).includes('junk'))
})

test('hostile: one replica can’t empty or block a snapshot', async () => {
  const reps = await cluster()
  const a = await client(reps)
  for (let i = 0; i < 10; i++) await (await a.put('notes', `k${i}`, i)).saved
  const evils: ((p: string, b: any) => any)[] = [
    () => ({}),
    () => new Response('<h1>hi</h1>'),
    () => new Response('', { status: 404 }),
    (_p, b) => ({ ...b, collections: {}, entries: [] }),
    (_p, b) => ({ ...b, app: 'other' }),
    (_p, b) => ({ ...b, entries: b.entries?.map((e: any) => ({ ...e, v: 'fake', t: e.t + 1 })) }),
  ]
  for (const evil of evils) for (let i = 0; i < 5; i++) {
    const snap = await takeSnapshot('https://x', { app: 'demo', modes: MODES, fetch: withEvil(reps, evil), pause: 1, log: () => {} })
    assert.equal(snap.entries.filter((e: any) => typeof e.v === 'number').length, 10)
  }
})

test('hostile: awkward keys, deep values and odd paths don’t break anyone', async () => {
  const reps = await cluster()
  const a = await client(reps)
  for (const k of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) await (await a.put('board', k, k)).saved
  let deep: any = 1
  for (let i = 0; i < 4000; i++) deep = [deep]
  await assert.rejects(a.put('notes', 'deep', deep), /nested/)
  await (await a.put('notes', 'ok', JSON.parse('{"__proto__":{"x":1},"toString":1}'))).saved
  reps.splice(0, 3, ...(await cluster()))
  for (let i = 0; i < 60; i++) await a.sync()
  for (const r of reps) assert.equal(held(r, 'board').length, 4)
  const raw = (path: string) =>
    new Promise<string>((ok, no) => {
      const u = new URL(reps[0].url)
      const s = connect(Number(u.port), u.hostname, () => s.write(`GET ${path} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`))
      let t = ''
      s.on('data', (d) => (t += d)).on('end', () => ok(t.slice(9, 12))).on('error', no)
    })
  for (const p of ['//', '/_store/', '/_store/compare?c=constructor&d=x', '/_store/export?part=9/2', '/_store/wait?c=nope', '/_store/pull?cur=%00,,:::,x:-1:9']) assert.match(await raw(p), /^(200|400|404)$/, p)
})

test('hostile: a signature has one spelling, so it can’t be turned into another entry', async () => {
  const [r] = await cluster(1)
  const a = await client([r], { replicas: 1 })
  await (await a.put('notes', 'k', 1)).saved
  const e = [...r.store.data.get('notes').values()][0].e
  const n = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n
  const raw = core.b64u.dec(e.sig)
  let s = n - BigInt('0x' + Buffer.from(raw.slice(32)).toString('hex'))
  for (let i = 63; i >= 32; i--) (raw[i] = Number(s & 255n)), (s >>= 8n)
  const twin = { ...e, sig: core.b64u.enc(raw) }
  assert.ok(await core.verify('demo', twin)) // the other half of the pair is a real signature
  for (const bad of [twin, { ...e, sig: e.sig + '==' }, { ...e, sig: e.sig + 'A' }, { ...e, sig: ' ' + e.sig.slice(1) }]) assert.equal(core.badShape(bad, Date.now()), 'bad signature')
})

test('a subscriber that throws, or an app that changes what it was given, doesn’t break the sync', async () => {
  const reps = await cluster()
  const a = await client(reps)
  const err = console.error
  console.error = () => {}
  try {
    a.subscribe('notes', () => {
      throw new Error('app bug')
    })
    await (await a.put('notes', 'k', { n: 1 })).saved
  } finally {
    console.error = err
  }
  assert.throws(() => a.get('notes', 'k').n++, TypeError)
  const mine = { n: 5 }
  await (await a.put('notes', 'k', mine)).saved
  mine.n = 9
  assert.equal(a.get('notes', 'k').n, 5)
  const b = await client(reps)
  await b.sync()
  assert.equal(b.list('notes')[0].value.n, 5)
})

test('visitors follow the servers’ moderators without being told who they are', async () => {
  const backend = memoryBackend()
  const pre = await openStore({ app: 'demo', collections: MODES, backend, live: false, fetch: () => Promise.reject(new Error('x')) })
  const reps = await cluster(3, { admins: [pre.me] })
  const [a, v, boss] = [await client(reps), await client(reps), await client(reps, { backend })]
  for (let i = 0; i < 3; i++) await (await a.put('notes', `spam${i}`, { text: 'buy' })).saved
  await syncAll([v, boss], 4)
  assert.equal(v.list('notes').length, 3)
  await boss.moderateAll('notes', a.me)
  await syncAll([boss, v], 6)
  assert.deepEqual(texts(v), [])
  // the author is told, rather than shown a save that didn't happen
  const again = await client(reps, { replicas: 3 })
  await again.sync()
  await assert.rejects(a.sync().then(() => a.put('notes', 'spam0', { text: 'x' })), /moderator/)
})

test('one address can’t fill the store at once, and removing still works when it’s full', async () => {
  const [r] = await cluster(1, { maxBytes: 200_000, byteBurst: 100_000, bytesPerMinute: 1000 })
  const a = await client([r], { replicas: 1 })
  for (let i = 0; i < 20; i++) void a.put('notes', `k${i}`, 'x'.repeat(15_000))
  await new Promise((x) => setTimeout(x, 500))
  assert.ok(r.store.info().bytes < 110_000)
  const [f] = await cluster(1, { maxBytes: 40_000 })
  const b = await client([f], { replicas: 1 })
  for (let i = 0; i < 4; i++) await (await b.put('notes', `k${i}`, 'x'.repeat(15_000))).saved
  const before = f.store.info().bytes
  await (await b.remove('notes', 'k0')).saved
  assert.ok(f.store.info().bytes < before)
  const [p] = await cluster(1, { maxPerAuthor: 20_000 })
  const c = await client([p], { replicas: 1 })
  for (let i = 0; i < 3; i++) await (await c.put('notes', `k${i}`, 'x'.repeat(15_000))).saved
  assert.equal(held(p).length, 1)
})

test('leaving in the middle of a download doesn’t leave the file open', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'site-'))
  writeFileSync(join(dir, 'big.bin'), Buffer.alloc(8_000_000))
  const server = createServer(staticSite(dir))
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  open.servers.push(server)
  const port = (server.address() as AddressInfo).port
  const fds = () => readdirSync('/proc/self/fd').length
  const before = fds()
  for (let i = 0; i < 30; i++)
    await new Promise<void>((ok) => {
      const s = connect(port, '127.0.0.1', () => s.write('GET /big.bin HTTP/1.1\r\nHost: x\r\n\r\n'))
      s.once('data', () => (s.destroy(), ok())).on('error', () => ok())
    })
  await new Promise((r) => setTimeout(r, 300))
  assert.ok(fds() - before < 8, `${fds() - before} left open`)
  const part = await fetch(`http://127.0.0.1:${port}/big.bin`, { headers: { range: 'bytes=10-19' } })
  assert.equal(part.status, 206)
  assert.equal((await part.arrayBuffer()).byteLength, 10)
})

test('limits: too big, future dates, unknown collections, too many writes, a full store', async () => {
  const [r] = await cluster(1, { burst: 5, perIpPerMinute: 1 })
  const a = await client([r], { replicas: 1 })
  await assert.rejects(a.put('notes', 'k', 'x'.repeat(17 * 1024)), /over/)
  await assert.rejects(a.put('notes', 'bad key!', 1), /bad key/)
  await assert.rejects(a.put('nope', 'k', 1), /no collection/)
  const three = await cluster()
  const far = await client(three, { clock: () => Date.now() + 3_600_000 })
  assert.equal((await (await far.put('notes', 'k', 'on time')).saved).replicas, 3) // the servers' time is used
  // the first questions all land on one replica: it keeps asking before it signs anything
  let asked = 0
  const unlucky = (path: string, init?: any) => route(asked++ < 4 ? three.slice(0, 1) : three)(path, init)
  const late = await client(three, { clock: () => Date.now() + 3_600_000, fetch: unlucky })
  assert.equal((await (await late.put('notes', 'k', 'also on time')).saved).replicas, 3)
  const ahead = { c: 'notes', k: 'k', v: 1, t: Date.now() + 90_000, by: 'x'.repeat(87), sig: 'y'.repeat(86) } // the time is checked first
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

test('an exportable key moves to another browser, which is then the same author; others never leave', async () => {
  const reps = await cluster()
  const one = await client(reps, { exportable: true })
  await (await one.put('notes', 'hello', 'from one')).saved
  const code = await one.exportKey()
  const backend = memoryBackend()
  const two = await client(reps, { exportable: true, backend })
  assert.notEqual(two.me, one.me)
  await assert.rejects(two.importKey(code.slice(0, -3)), /complete ID code/)
  await assert.rejects(two.importKey(code.slice(0, -43) + 'A'.repeat(43)), /mistake/)
  assert.equal(await two.importKey(` ${code}\n`), one.me)
  const again = await client(reps, { exportable: true, backend })
  assert.equal(again.me, one.me)
  await again.sync()
  await (await again.put('notes', 'hello', 'edited by two')).saved
  await syncAll([one])
  assert.equal(one.get('notes', 'hello'), 'edited by two')
  assert.equal(await again.exportKey(), code)
  const stays = await client(reps)
  await assert.rejects(stays.exportKey(), /stay in this browser/)
})

test('a bad connection: one stuck request doesn’t hold up a write, a later write, or reading', async () => {
  const reps = await cluster()
  let n = 0
  // every third push hangs for nine seconds
  const bad = (path: string, init?: any) => (init?.method === 'POST' && n++ % 3 === 0 ? new Promise((r) => setTimeout(r, 9000)).then(() => route(reps)(path, init)) : route(reps)(path, init))
  const a = await client(reps, { fetch: bad, live: true })
  const b = await client(reps, { live: true })
  await until(() => a.status().online && b.status().online)
  const t = Date.now()
  const one = await a.put('notes', 'one', 1)
  const two = await a.put('notes', 'two', 2)
  await until(() => texts(b).length === 2, 6000)
  assert.deepEqual([await one.saved, await two.saved], [{ replicas: 3 }, { replicas: 3 }])
  assert.ok(Date.now() - t < 8500, `took ${Date.now() - t} ms`)
})

test('reading goes on while healing is stuck', async () => {
  const reps = await cluster()
  const stuck = (path: string, init?: any) => (/compare/.test(path) ? new Promise<never>(() => {}) : route(reps)(path, init))
  const a = await client(reps)
  await (await a.put('notes', 'first', 'x')).saved
  const b = await client(reps, { fetch: stuck, live: true })
  await until(() => texts(b).length === 1)
  await (await a.put('notes', 'second', 'y')).saved
  await until(() => texts(b).length === 2, 2500)
})

const TAKE = { app: 'demo', modes: MODES, pause: 5, log: () => {} }
test('the keeper: what a replica lost is given back, everything is saved, and a lost app’s copy stays', async () => {
  const reps = await cluster()
  const a = await client(reps)
  for (let i = 0; i < 5; i++) await (await a.put('notes', `k${i}`, i)).saved
  reps.splice(0, 1, await replica()) // one restarts empty, nobody is visiting
  const snap = await takeSnapshot('http://x', { ...TAKE, fetch: route(reps) as any })
  assert.equal(snap.entries.length, 5)
  assert.equal(snap.missing.length, 5)
  assert.ok(!('missing' in JSON.parse(JSON.stringify(snap))), 'it isn’t written to the file')
  await giveSnapshot('http://x', { entries: snap.missing }, { fetch: route(reps) as any, pause: 5, log: () => {} })
  assert.deepEqual(reps.map((r) => held(r).length), [5, 5, 5])
  assert.equal((await takeSnapshot('http://x', { ...TAKE, fetch: route(reps) as any })).missing.length, 0)
  // all three restart at once: the saved copy brings everything back
  reps.splice(0, 3, ...(await cluster()))
  const after = await takeSnapshot('http://x', { ...TAKE, backup: snap, fetch: route(reps) as any })
  assert.deepEqual([after.entries.length, after.missing.length], [5, 5])
  await giveSnapshot('http://x', { entries: after.missing }, { fetch: route(reps) as any, pause: 5, log: () => {} })
  assert.deepEqual(reps.map((r) => held(r).length), [5, 5, 5])
})

test('a replica that gets a write later, through healing, is counted too', async () => {
  const reps = await cluster()
  let cut = true
  const part = (path: string, init?: any) => fetch((cut ? reps.slice(0, 2) : reps)[Math.floor(Math.random() * (cut ? 2 : 3))].url + path, init)
  const a = await client(reps, { fetch: part })
  await (await a.put('notes', 'k', 1)).saved
  assert.equal(a.list('notes')[0].saved, 2)
  cut = false
  for (let i = 0; i < 12 && a.list('notes')[0].saved < 3; i++) await a.sync()
  assert.equal(a.list('notes')[0].saved, 3)
})

test('a reader isn’t sent the same thing by each replica, and still misses nothing', async () => {
  const reps = await cluster(3, { holdMs: 3000 })
  const a = await client(reps)
  let answers = 0
  const counted = async (path: string, init?: any) => {
    const r: any = await route(reps)(path, init)
    if (/wait/.test(path)) {
      const j = await r.clone().json()
      if (j.entries.length) answers++
    }
    return r
  }
  const b = await client(reps, { fetch: counted, live: true })
  await until(() => b.status().online)
  await new Promise((r) => setTimeout(r, 300))
  answers = 0
  for (let i = 0; i < 6; i++) {
    await (await a.put('notes', `k${i}`, i)).saved
    await until(() => texts(b).length === i + 1, 2000)
    await new Promise((r) => setTimeout(r, 250))
  }
  assert.ok(answers <= 9, `${answers} answers for 6 writes`)
  // an edit isn't taken for what it replaces
  await (await a.put('notes', 'k0', 'edited')).saved
  await until(() => texts(b).includes('edited'), 2000)
})

test('a page in the background reads live; a page that comes back reads at once, on a fresh connection', async () => {
  const reps = await cluster()
  const g = globalThis as any
  const win = new EventTarget()
  const doc: any = new EventTarget()
  doc.hidden = true
  const was = { document: g.document, add: g.addEventListener, rem: g.removeEventListener }
  Object.assign(g, { document: doc, addEventListener: win.addEventListener.bind(win), removeEventListener: win.removeEventListener.bind(win) })
  try {
    const a = await client(reps)
    const b = await client(reps, { live: true })
    await until(() => b.status().online)
    await (await a.put('notes', 'covered', 'seen')).saved
    await until(() => texts(b).includes('seen'), 1500) // it used to take up to 30 s
    // the connection dies silently, as after a laptop's sleep
    let dead = true
    const c = await client(reps, { live: true, fetch: (path: string, init?: any) => (dead && /wait/.test(path) ? new Promise((_, no) => init.signal.addEventListener('abort', () => no(init.signal.reason))) : route(reps)(path, init)) })
    await until(() => c.status().online)
    await (await a.put('notes', 'later', 'back')).saved
    const now = Date.now
    Date.now = () => now() + 13_000
    dead = false
    doc.hidden = false
    doc.dispatchEvent(new Event('visibilitychange'))
    Date.now = now
    await until(() => texts(c).includes('back'), 1500)
    assert.equal(c.status().error, null)
    c.close()
    b.close()
  } finally {
    g.document = was.document
    g.addEventListener = was.add
    g.removeEventListener = was.rem
    if (was.document === undefined) delete g.document
  }
})

test('what matters for a moment only (passing) never holds up the rest, and still arrives', async () => {
  const reps = await cluster(3, { collections: { notes: { mode: 'own' }, here: { mode: 'own' } } })
  const cols = { collections: { notes: 'own', here: 'own' }, passing: ['here'] }
  const slow = async (path: string, init?: any) => {
    const r = await route(reps)(path, init)
    await new Promise((x) => setTimeout(x, 150)) // the way back
    return r
  }
  const talkers = await Promise.all([1, 2, 3].map(() => client(reps, cols)))
  const a = await client(reps, cols)
  const b = await client(reps, { ...cols, live: true, fetch: slow })
  await until(() => b.status().online)
  await new Promise((r) => setTimeout(r, 900))
  let busy = true
  const chatter = Promise.all(talkers.map(async (t, i) => { for (let n = 0; busy; n++) { await t.put('here', 'now', n); await new Promise((r) => setTimeout(r, 60 + i * 20)) } }))
  const lat: number[] = []
  for (let i = 0; i < 8; i++) {
    const t = Date.now()
    await a.put('notes', `k${i}`, i)
    await until(() => texts(b).length === i + 1, 3000)
    lat.push(Date.now() - t)
    await new Promise((r) => setTimeout(r, 500))
  }
  busy = false
  await chatter
  assert.ok([...lat].sort((x, y) => x - y)[4] < 300, `took ${lat.join(' ')} ms`)
  await until(() => b.list('here').length === 3)
  // and it survives like anything else: a newcomer gets it
  const c = await client(reps, { ...cols, live: true })
  await until(() => c.list('here').length === 3 && texts(c).length === 8)
})
