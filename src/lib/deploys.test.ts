import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { GitHubError } from './checker/index.ts'
import { checkDeploy, judge, listed, perRepo } from './deploys.ts'
import { checkStore } from './storeCheck.ts'
// @ts-expect-error plain JavaScript
import { createStore } from '../../shipyard-store/server.mjs'
// @ts-expect-error plain JavaScript
import { memoryBackend, openStore } from '../../shipyard-store/client.mjs'

const at = (key: string, r: unknown, t = 1, mine = false) => ({ key, value: r === null ? null : { r }, at: t, mine })

test('a deploy counts once, whoever sends it; malformed entries are left out', () => {
  const l = listed([
    at('5', 'a/b', 10),
    at('5', 'A/B', 4, true),
    at('6', 'a/b', 12),
    at('7', 'c/d', 3),
    at('x', 'a/b'),
    at('0', 'a/b'),
    at('8', 'a/b/c'),
    at('9', '../x'),
    at('10', '<img>/x'),
    at('11', { toString: 1 }),
    at('12', null),
  ])
  assert.deepEqual(l.map((x) => `${x.repo.toLowerCase()}#${x.id}@${x.at}`), ['b#6@12', 'b#5@4', 'd#7@3'])
  assert.equal(l[1].mine, true)
  assert.deepEqual(perRepo(l).map((x) => x.id), [6, 7])
  assert.deepEqual(perRepo(l, (x) => x.id === 6).map((x) => x.id), [5, 7]) // a refused one doesn't hide the repo
})

const REC = { sha: 'abc', environment: 'ms-computer', created_at: '2026-12-01T00:00:00Z', description: 'Deployed by Shipyard', payload: { ms_computer_deployment: 'dep_12ab' }, creator: { login: 'github-actions[bot]', type: 'Bot' } }
test('GitHub’s record decides: the environment, the ms.computer id and who recorded it', () => {
  const st = [{ environment_url: 'https://x-a1234.ms.computer', log_url: 'https://github.com/a/b/actions/runs/1' }]
  const good = judge(REC, st)
  assert.ok(good.ok && good.url === 'https://x-a1234.ms.computer' && good.run)
  assert.ok(judge({ ...REC, environment: 'ms-computer-v2' }, st).ok)
  assert.equal(judge({ ...REC, environment: 'ms-computer-preview' }, st).ok, false)
  assert.equal(judge({ ...REC, environment: 'production' }, st).ok, false)
  assert.equal(judge({ ...REC, payload: {} }, st).ok, false)
  assert.equal(judge({ ...REC, payload: null }, st).ok, false)
  assert.equal(judge({ ...REC, creator: { login: 'someone', type: 'User' } }, st).ok, false)
  // an address somewhere else isn't linked
  const odd = judge(REC, [{ environment_url: 'https://evil.com', log_url: 'javascript:alert(1)' }])
  assert.ok(odd.ok && odd.url === null && odd.run === null)
})

test('asking GitHub: missing means no, and a limit is never a verdict', async () => {
  const l = { owner: 'a', repo: 'b', id: 5 }
  const get = (async (p: string) => (p.includes('statuses') ? [] : REC)) as never
  assert.equal((await checkDeploy(l, get)).ok, true)
  const gone = (async () => Promise.reject(new GitHubError('not found', 404))) as never
  assert.equal((await checkDeploy(l, gone)).ok, false)
  const limit = (async () => Promise.reject(new GitHubError('limit', 403))) as never
  await assert.rejects(checkDeploy(l, limit), /limit/)
})

test('the live check: counts valid signatures, agreement and what is older than the running version', async () => {
  const mk = async (clock = Date.now) => {
    const store = createStore({ app: 'shipyard', collections: { deploys: { mode: 'own' } }, snapshot: null, clock })
    const server = createServer(async (q, s) => void ((await store.handle(q, s)) || s.writeHead(404).end()))
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    return { store, server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }
  }
  const reps = await Promise.all([mk(), mk(), mk()])
  const any = ((p: string, i?: RequestInit) => fetch(reps[Math.floor(Math.random() * 3)].url + p, i)) as typeof fetch
  const c = await openStore({ app: 'shipyard', collections: { deploys: 'own' }, fetch: any, backend: memoryBackend(), live: false })
  for (const k of ['a', 'b', 'c']) await (await c.put('deploys', k, 1)).saved
  let r = await checkStore('shipyard', { fetchImpl: any, pause: 1 })
  assert.deepEqual([r.replicas.length, r.entries, r.signed, r.bad, r.agree, r.older], [3, 3, 3, 0, true, 0])
  // a redeploy: new servers, the same entries
  const entries = [...reps[0].store.data.get('deploys').values()].map((x: { e: object }) => x.e)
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
