import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { siteKey, tally } from './likes.ts'
import { checkStore } from './storeCheck.ts'
// @ts-expect-error plain JavaScript
import { createStore } from '../../shipyard-store/server.mjs'
// @ts-expect-error plain JavaScript
import { memoryBackend, openStore } from '../../shipyard-store/client.mjs'

test('likes are for ms.computer sites, one per author, and only a like counts', () => {
  assert.equal(siteKey('https://the-1024-g4125.ms.computer/'), 'the-1024-g4125.ms.computer')
  assert.equal(siteKey('https://example.com'), null)
  assert.equal(siteKey('https://x.ms.computer.evil.com'), null)
  const { count, mine } = tally([
    { key: 'a', value: 1, mine: true },
    { key: 'a', value: 1, mine: false },
    { key: 'a', value: 99, mine: false },
    { key: 'b', value: { x: 1 }, mine: false },
  ])
  assert.equal(count.get('a'), 2)
  assert.equal(count.get('b'), undefined)
  assert.deepEqual([...mine], ['a'])
})

test('the live check: counts valid signatures, agreement and what is older than the running version', async () => {
  const mk = async (clock = Date.now) => {
    const store = createStore({ app: 'shipyard', collections: { likes: { mode: 'own' } }, snapshot: null, clock })
    const server = createServer(async (q, s) => void ((await store.handle(q, s)) || s.writeHead(404).end()))
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    return { store, server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }
  }
  const reps = await Promise.all([mk(), mk(), mk()])
  const any = ((p: string, i?: RequestInit) => fetch(reps[Math.floor(Math.random() * 3)].url + p, i)) as typeof fetch
  const c = await openStore({ app: 'shipyard', collections: { likes: 'own' }, fetch: any, backend: memoryBackend(), live: false })
  for (const k of ['a', 'b', 'c']) await (await c.put('likes', k, 1)).saved
  let r = await checkStore('shipyard', { fetchImpl: any, pause: 1 })
  assert.deepEqual([r.replicas.length, r.entries, r.signed, r.bad, r.agree, r.older], [3, 3, 3, 0, true, 0])
  // a redeploy: new servers, the same entries
  const entries = [...reps[0].store.data.get('likes').values()].map((x: { e: object }) => x.e)
  reps.forEach((x) => x.server.close())
  await new Promise((r) => setTimeout(r, 30))
  reps.splice(0, 3, ...(await Promise.all([mk(), mk(), mk()])))
  for (const x of reps) for (const e of entries) x.store.merge(e)
  await new Promise((r) => setTimeout(r, 20))
  r = await checkStore('shipyard', { fetchImpl: any, pause: 1 })
  assert.deepEqual([r.signed, r.agree, r.older], [3, true, 3])
  // one replica makes something up
  reps[1].store.merge({ ...entries[0], k: 'fake' })
  r = await checkStore('shipyard', { fetchImpl: any, pause: 1 })
  assert.deepEqual([r.signed, r.bad, r.agree], [3, 1, false])
  reps.forEach((x) => (x.server.closeAllConnections(), x.server.close()))
})
