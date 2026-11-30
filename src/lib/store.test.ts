import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { Report } from './checker/types.ts'
import { parseCollections, storeFix, storeKind, storeSnippet } from './store.ts'
import { generateWorkflow, readWorkflowConfig } from './workflow.ts'
import { WORKFLOW_PATH } from './setup.ts'

const report = (over: Record<string, unknown> = {}) =>
  ({
    repo: { owner: 'o', repo: 'My.Site', branch: 'main' },
    verdict: { kind: 'ready' },
    findings: [],
    detection: { mode: 'static', packageManager: 'none', hasLockfile: false, nodeVersion: '22', buildCommand: '', outputDir: '.', workingDir: '.', ...over },
  }) as unknown as Report
const lib = Object.fromEntries(['core', 'server', 'client', 'serve', 'snapshot'].map((n) => [`${n}.mjs`, readFileSync(new URL(`../../shipyard-store/${n}.mjs`, import.meta.url), 'utf8')]))

test('offered for static sites and Node servers only', () => {
  assert.equal(storeKind(report()), 'static')
  assert.equal(storeKind(report({ mode: 'dynamic', packageManager: 'npm' })), 'node')
  assert.equal(storeKind(report({ mode: 'dynamic' })), null) // Go, Python
  assert.equal(storeKind({ ...report(), verdict: { kind: 'unsupported' } } as Report), null)
})

test('collection names: simple words, no repeats', () => {
  assert.deepEqual(parseCollections('notes, votes'), ['notes', 'votes'])
  assert.equal(parseCollections(''), null)
  assert.equal(parseCollections('notes notes'), null)
  assert.equal(parseCollections("x'); alert(1)"), null)
})

test('the pull request: library, settings and a workflow that carries the data', async () => {
  const changes = await storeFix(report(), lib, ['notes'], 'own').build(async () => null)
  assert.deepEqual(changes.map((c) => c.path), [...Object.keys(lib).map((n) => `shipyard-store/${n}`), 'store.config.json', WORKFLOW_PATH])
  assert.deepEqual(JSON.parse(changes.at(-2)!.after!), { app: 'my-site', collections: { notes: 'own' }, admins: [] })
  const y = changes.at(-1)!.after!
  assert.equal(readWorkflowConfig(y)!.config.store, true)
  assert.match(y, /snapshot\.mjs take "\$URL" store-snapshot\.json/)
  assert.match(y, /snapshot\.mjs take "\$STORE_URL"/)
  assert.ok(y.indexOf('snapshot.mjs take "$STORE_URL"') < y.indexOf('mscomputer teardown "$DEP"'))
  assert.match(y, /snapshot\.mjs give "\$URL"/)
  assert.doesNotMatch(y, /build --static/)
  assert.match(storeSnippet('a', ['my-notes'], 'own'), /'my-notes': 'own'/)
})

test('existing settings are kept: the workflow’s own config, and store.config.json', async () => {
  const before = generateWorkflow({ appName: 'mine', mode: 'static', branch: 'prod', packageManager: 'npm', nodeVersion: '20', buildCommand: 'npm run build', outputDir: 'out', workingDir: 'web', previews: true })
  const files: Record<string, string> = { [WORKFLOW_PATH]: before, 'web/store.config.json': '{"app":"mine"}' }
  const changes = await storeFix(report({ workingDir: 'web' }), lib, ['notes'], 'own').build(async (p) => files[p] ?? null)
  assert.ok(!changes.some((c) => c.path === 'web/store.config.json'))
  const cfg = readWorkflowConfig(changes.at(-1)!.after!)!.config
  assert.deepEqual([cfg.branch, cfg.outputDir, cfg.previews, cfg.store], ['prod', 'out', true, true])
})

test('a site served by Caddy isn’t switched, so its rules can’t get lost', async () => {
  const y = generateWorkflow({ appName: 'x', mode: 'static', branch: 'main', packageManager: 'none', nodeVersion: '22', buildCommand: '', outputDir: '.', workingDir: '.', caddyfile: 'Caddyfile' })
  await assert.rejects(storeFix(report(), lib, ['notes'], 'own').build(async (p) => (p === WORKFLOW_PATH ? y : null)), /Caddy/)
})
