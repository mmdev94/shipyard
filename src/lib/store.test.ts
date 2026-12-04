import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { Report } from './checker/types.ts'
import { parseCollections, storeFix, storeKind, storeSnippet } from './store.ts'
import { generateWorkflow, readWorkflowConfig, type WorkflowConfig } from './workflow.ts'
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
  const fix = storeFix(report(), lib, ['notes'], 'own')
  const changes = await fix.build(async () => null)
  assert.deepEqual(changes.map((c) => c.path), [...Object.keys(lib).map((n) => `shipyard-store/${n}`), 'store.config.json', WORKFLOW_PATH])
  assert.deepEqual(fix.use, { app: 'my-site', modes: { notes: 'own' }, bundled: false, kind: 'static', dir: '' })
  assert.deepEqual(JSON.parse(changes.at(-2)!.after!), { app: 'my-site', collections: { notes: 'own' }, admins: [] })
  const y = changes.at(-1)!.after!
  assert.equal(readWorkflowConfig(y)!.config.store, true)
  const deploy = y.slice(0, y.indexOf('\n  take-down:'))
  assert.match(deploy, /snapshot\.mjs" take "\$URL" store-snapshot\.json/)
  assert.ok(deploy.lastIndexOf('take_late || exit 1') < deploy.indexOf('teardown_app "Taking the old version down failed" "$DEP"'))
  assert.equal(deploy.split('take_late || exit 1').length, 3) // before deploying, and again before tearing down
  assert.match(deploy, /snapshot\.mjs" give "\$URL"/)
  const down = y.slice(y.indexOf('\n  take-down:'))
  assert.ok(down.indexOf('snapshot.mjs" take') < down.indexOf('teardown_app "Taking the site down failed"'))
  assert.doesNotMatch(y, /build --static/)
  assert.match(storeSnippet('a', { 'my-notes': 'own' }), /'my-notes': 'own'/)
})

test('existing settings are kept: the workflow’s own config, and store.config.json', async () => {
  const before = generateWorkflow({ appName: 'mine', mode: 'static', branch: 'prod', packageManager: 'npm', nodeVersion: '20', buildCommand: 'npm run build', outputDir: 'out', workingDir: 'web', previews: true })
  const files: Record<string, string> = { [WORKFLOW_PATH]: before, 'web/store.config.json': '{"app":"mine"}' }
  files['web/store.config.json'] = '{"app":"mine","collections":{"votes":"shared"}}'
  // the check found the app in another folder; the workflow's own settings win
  const fix = storeFix(report({ workingDir: 'site' }), lib, ['notes'], 'own')
  assert.equal(fix.use.dir, 'site/', 'a first guess from the check, before anything is read')
  const changes = await fix.build(async (p) => files[p] ?? null)
  assert.ok(changes.some((c) => c.path === 'web/shipyard-store/client.mjs'))
  // the page snippet after the merge follows the settings the repo already has
  assert.deepEqual(fix.use, { app: 'mine', modes: { votes: 'shared' }, bundled: true, kind: 'static', dir: 'web/' })
  assert.match(fix.prBody, /openStore\(\{ app: 'mine', collections: \{ votes: 'shared' \} \}\)/)
  assert.match(fix.prBody, /from '\.\/shipyard-store\/client\.mjs'/) // it has a build step
  assert.ok(!changes.some((c) => c.path === 'web/store.config.json'))
  const cfg = readWorkflowConfig(changes.at(-1)!.after!)!.config
  assert.deepEqual([cfg.branch, cfg.outputDir, cfg.previews, cfg.store], ['prod', 'out', true, true])
})

test('settings edited on the check page are used while the repo has no workflow; its own workflow still wins', async () => {
  // what the deploy panel there would commit: here, an app in web/ with a build step
  const edited: WorkflowConfig = { appName: 'shop-front', mode: 'static', branch: 'main', packageManager: 'npm', nodeVersion: '22', buildCommand: 'npm run build', outputDir: 'dist', workingDir: 'web' }
  const fix = storeFix(report(), lib, ['notes'], 'own', edited)
  assert.deepEqual([fix.use.dir, fix.use.bundled], ['web/', true], 'the first guess follows them too')
  const changes = await fix.build(async () => null)
  assert.ok(changes.some((c) => c.path === 'web/shipyard-store/client.mjs'))
  assert.ok(changes.some((c) => c.path === 'web/store.config.json'))
  const cfg = readWorkflowConfig(changes.at(-1)!.after!)!.config
  assert.deepEqual([cfg.appName, cfg.buildCommand, cfg.outputDir, cfg.workingDir, cfg.store], ['shop-front', 'npm run build', 'dist', 'web', true])
  assert.equal(fix.use.app, 'my-site', 'the store’s own name still comes from the repo')

  const own = generateWorkflow({ appName: 'mine', mode: 'static', branch: 'main', packageManager: 'none', nodeVersion: '22', buildCommand: '', outputDir: '.', workingDir: '.' })
  const kept = storeFix(report(), lib, ['notes'], 'own', edited)
  const after = await kept.build(async (p) => (p === WORKFLOW_PATH ? own : null))
  assert.deepEqual([readWorkflowConfig(after.at(-1)!.after!)!.config.appName, kept.use.dir, kept.use.bundled], ['mine', '', false])
})

test('a site served by Caddy isn’t switched, so its rules can’t get lost', async () => {
  const y = generateWorkflow({ appName: 'x', mode: 'static', branch: 'main', packageManager: 'none', nodeVersion: '22', buildCommand: '', outputDir: '.', workingDir: '.', caddyfile: 'Caddyfile' })
  await assert.rejects(storeFix(report(), lib, ['notes'], 'own').build(async (p) => (p === WORKFLOW_PATH ? y : null)), /Caddy/)
})

test('a deploy is recorded before its data is sent, and sending can’t stall the run', () => {
  const y = generateWorkflow({ appName: 'x', mode: 'static', branch: 'main', packageManager: 'npm', nodeVersion: '22', buildCommand: 'npm run build', outputDir: 'dist', workingDir: '.', store: true })
  const at = (name: string) => y.indexOf(`- name: ${name}`)
  assert.ok(at('Deploy') < at('Record the deployment on GitHub'))
  assert.ok(at('Record the deployment on GitHub') < at('Bring the latest data along'))
  const give = y.slice(at('Bring the latest data along'), at('Save the app identity and delete the setup token'))
  assert.match(give, /timeout-minutes: 6/)
  assert.match(give, /continue-on-error: true/)
})
