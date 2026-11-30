// Runs the workflow's own "Copy the app's data" script against a stubbed `gh`
// and a real store on localhost, the way GitHub runs it (bash -e).
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { generateWorkflow } from './workflow.ts'
// @ts-expect-error plain JavaScript
import { createStore } from '../../shipyard-store/server.mjs'
// @ts-expect-error plain JavaScript
import { memoryBackend, openStore } from '../../shipyard-store/client.mjs'

const yaml = generateWorkflow({ appName: 'x', mode: 'static', branch: 'main', packageManager: 'none', nodeVersion: '22', buildCommand: '', outputDir: '.', workingDir: '.', store: true })
const step = /- name: Copy the app's data\n[\s\S]*?run: \|\n([\s\S]*?)\n\n/.exec(yaml)![1].replace(/^ {10}/gm, '')
const LIB = new URL('../../shipyard-store', import.meta.url).pathname
const CONFIG = { app: 'demo', collections: { notes: 'own' }, admins: [] }

async function run(opts: { store?: boolean; url?: string; backup?: object; without?: boolean }) {
  const dir = mkdtempSync(join(tmpdir(), 'take-'))
  const [bin, app, temp] = ['bin', 'app', 'temp'].map((d) => join(dir, d))
  for (const d of [bin, app, temp]) mkdirSync(d)
  writeFileSync(join(dir, 'store.config.json'), JSON.stringify(CONFIG))
  if (opts.backup) writeFileSync(join(dir, 'store-data.json'), JSON.stringify(opts.backup))
  const rec = opts.store === undefined ? '' : JSON.stringify({ payload: { ms_computer_deployment: 'dep_1', store: opts.store }, statuses_url: 'repos/o/r/deployments/1/statuses' })
  // gh answers what the --jq filters would; unzip just puts the saved copy in place
  writeFileSync(join(bin, 'gh'), `#!/bin/bash\ncase "$2" in\n *artifacts?name*) echo "${opts.backup ? 7 : ''}" ;;\n *artifacts/7/zip) echo zip ;;\n *statuses*) echo "${opts.url ?? ''}" ;;\n *deployments?env*) echo '${rec}' ;;\nesac\n`)
  writeFileSync(join(bin, 'unzip'), `#!/bin/bash\ncp "${dir}/store-data.json" "\${@: -1}/"\n`)
  for (const f of ['gh', 'unzip']) chmodSync(join(bin, f), 0o755)
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, RUNNER_TEMP: temp, GITHUB_ENV: join(dir, 'env'), GITHUB_REPOSITORY: 'o/r', STORE_LIB: LIB, STORE_CONFIG: join(dir, 'store.config.json'), WITHOUT: opts.without ? 'true' : '' }
  const child = spawn('bash', ['-e', '-c', `git init -q . && ${step}`], { cwd: app, env })
  let out = ''
  child.stdout.on('data', (d) => (out += d))
  child.stderr.on('data', (d) => (out += d))
  const code = await new Promise<number>((r) => child.on('close', r))
  const snap = join(app, 'store-snapshot.json')
  return {
    code,
    out,
    entries: existsSync(snap) ? (JSON.parse(readFileSync(snap, 'utf8')).entries as { v: unknown }[]).map((e) => e.v).sort() : null,
    kept: existsSync(join(temp, 'store-data.json')),
    env: existsSync(join(dir, 'env')) ? readFileSync(join(dir, 'env'), 'utf8') : '',
  }
}

async function liveApp(notes: string[], status?: number) {
  const store = createStore({ app: 'demo', collections: { notes: { mode: 'own' } }, snapshot: null })
  const server = createServer(async (req, res) => {
    if (status) return void res.writeHead(status).end()
    if (!(await store.handle(req, res))) res.writeHead(404).end()
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  if (notes.length) {
    const c = await openStore({ app: 'demo', collections: { notes: 'own' }, base: url + '/_store', replicas: 1, backend: memoryBackend(), live: false })
    for (const n of notes) await (await c.put('notes', n, n)).saved
  }
  return { url, entries: [...store.data.get('notes').values()].map((x: { e: object }) => x.e), close: () => (server.closeAllConnections(), server.close()) }
}

test('the data step: reads the running app, and keeps what an earlier copy has besides', async () => {
  const before = await liveApp(['old'])
  const app = await liveApp(['a', 'b'])
  const r = await run({ store: true, url: app.url, backup: { app: 'demo', entries: before.entries } })
  assert.equal(r.code, 0, r.out)
  assert.deepEqual(r.entries, ['a', 'b', 'old'])
  assert.ok(r.kept && r.env.includes(`STORE_URL=${app.url}`))
  app.close()
  before.close()
})

test('the data step: an app that isn’t running starts from the saved copy; nothing saved is said plainly', async () => {
  const before = await liveApp(['old'])
  before.close()
  const down = await liveApp([], 503)
  const r = await run({ store: true, url: down.url, backup: { app: 'demo', entries: before.entries } })
  assert.equal(r.code, 0, r.out)
  assert.deepEqual(r.entries, ['old'])
  assert.ok(!r.env.includes('STORE_URL'))
  const none = await run({ store: true, url: down.url })
  assert.equal(none.code, 0, none.out)
  assert.match(none.out, /no saved copy/)
  down.close()
})

test('the data step: a running app that can’t be read stops the deploy, unless asked to go on', async () => {
  const before = await liveApp(['old'])
  before.close()
  const broken = await liveApp([], 500)
  const backup = { app: 'demo', entries: before.entries }
  const r = await run({ store: true, url: broken.url, backup })
  assert.equal(r.code, 1)
  assert.match(r.out, /Nothing was replaced/)
  const go = await run({ store: true, url: broken.url, backup, without: true })
  assert.equal(go.code, 0, go.out)
  assert.deepEqual(go.entries, ['old'])
  broken.close()
  const lost = await run({ store: true, url: '' })
  assert.equal(lost.code, 1)
})

test('the data step: a version without the store isn’t asked, whatever it would answer', async () => {
  const first = await run({})
  assert.equal(first.code, 0, first.out)
  assert.equal(first.entries, null)
  const before = await run({ store: false, url: 'http://127.0.0.1:1' })
  assert.equal(before.code, 0, before.out)
})

test('the data step: a saved copy is checked, entry by entry', async () => {
  const before = await liveApp(['real'])
  before.close()
  const fake = before.entries.map((e) => ({ ...e, v: 'fake', k: 'fake' }))
  const r = await run({ store: false, url: 'x', backup: { app: 'demo', entries: [...before.entries, ...fake, null, 5] } })
  assert.equal(r.code, 0, r.out)
  assert.deepEqual(r.entries, ['real'])
})
