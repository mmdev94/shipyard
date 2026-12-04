import { test } from 'node:test'
import assert from 'node:assert/strict'
import sodium from 'libsodium-wrappers'
import { mergeOutcome, mergePr, openAndMerge, openFixPr, openFixPrFor, type FixStep, type OpenedPr } from './fixpr.ts'
import { repoCaller, toBase64 } from './deploy.ts'
import { availableFixes } from '../fixes.ts'
import { storeFix } from '../store.ts'
import type { Report } from '../checker/types.ts'

const TOKEN = 'github_pat_' + 'D'.repeat(40)
const report = {
  repo: { owner: 'me', repo: 'site', branch: 'main', url: '' },
  detection: { framework: 'vite', workingDir: '.' },
  findings: [],
  verdict: { kind: 'fix' },
  scanned: { files: 0, totalFiles: 0, truncated: false },
  paths: ['.env', 'index.html'],
} as unknown as Report
const fix = availableFixes(report)[0]

function fake(opts: { push?: boolean; branchTaken?: boolean; env?: string | null } = {}) {
  const calls: { method: string; path: string; body?: any }[] = []
  const json = (status: number, body?: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status })
  const fetchImpl = async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const path = url.replace('https://api.github.com/repos/me/site', '')
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ method, path, body })
    if (path === '') return json(200, { permissions: { push: opts.push ?? true } })
    if (path === '/git/ref/heads/main') return json(200, { object: { sha: 'head1' } })
    if (path === '/contents/.env?ref=head1') return opts.env === null ? json(404, {}) : json(200, { content: toBase64(opts.env ?? 'KEY=1'), encoding: 'base64' })
    if (path === '/contents/.gitignore?ref=head1') return json(200, { content: toBase64('dist\n'), encoding: 'base64' })
    if (path === '/git/commits/head1') return json(200, { tree: { sha: 'tree0' } })
    if (method === 'POST' && path === '/git/trees') return json(201, { sha: 'tree1' })
    if (method === 'POST' && path === '/git/commits') return json(201, { sha: 'commit1' })
    if (method === 'POST' && path === '/git/refs') {
      const taken = opts.branchTaken && body.ref === 'refs/heads/shipyard/remove-env-files'
      return taken ? json(422, { message: 'Reference already exists' }) : json(201, {})
    }
    if (method === 'POST' && path === '/pulls') return json(201, { html_url: 'https://github.com/me/site/pull/4', number: 4 })
    return json(500, { message: `no route ${method} ${path}` })
  }
  return { calls, fetchImpl }
}

test('opens a PR from a fresh branch with one commit, reading files at the current head', async () => {
  const f = fake()
  const r = await openFixPr({ owner: 'me', repo: 'site', branch: 'main', token: TOKEN, fix, fetchImpl: f.fetchImpl })
  assert.equal(r.number, 4)
  const tree = f.calls.find((c) => c.path === '/git/trees')!.body
  assert.equal(tree.base_tree, 'tree0')
  assert.deepEqual(tree.tree.map((e: any) => [e.path, e.sha === null ? 'delete' : 'write']), [['.env', 'delete'], ['.gitignore', 'write']])
  assert.deepEqual(f.calls.find((c) => c.path === '/git/commits' && c.method === 'POST')!.body.parents, ['head1'])
  const pr = f.calls.find((c) => c.path === '/pulls')!.body
  assert.deepEqual([pr.head, pr.base, pr.title], ['shipyard/remove-env-files', 'main', 'Remove committed .env files'])
  assert.ok(!f.calls.some((c) => c.method === 'PATCH' || c.path.startsWith('/git/refs/heads/main')), 'never writes to the base branch')
})

test('an existing fix branch gets a suffix instead of being overwritten', async () => {
  const f = fake({ branchTaken: true })
  await openFixPr({ owner: 'me', repo: 'site', branch: 'main', token: TOKEN, fix, fetchImpl: f.fetchImpl })
  const refs = f.calls.filter((c) => c.path === '/git/refs').map((c) => c.body.ref)
  assert.equal(refs.length, 2)
  assert.match(refs[1], /^refs\/heads\/shipyard\/remove-env-files-[a-z0-9]+$/)
  assert.equal(f.calls.find((c) => c.path === '/pulls')!.body.head, refs[1].replace('refs/heads/', ''))
})

test('read-only tokens and already-fixed repos stop before writing anything', async () => {
  const ro = fake({ push: false })
  await assert.rejects(openFixPr({ owner: 'me', repo: 'site', branch: 'main', token: TOKEN, fix, fetchImpl: ro.fetchImpl }), /only read this repo/)
  assert.ok(!ro.calls.some((c) => c.method !== 'GET'))
  const fixed = fake({ env: null })
  // .env gone already, and .gitignore still needs the block → only .gitignore changes; still a PR
  const r = await openFixPr({ owner: 'me', repo: 'site', branch: 'main', token: TOKEN, fix, fetchImpl: fixed.fetchImpl })
  assert.deepEqual(r.changes.map((c) => c.path), ['.gitignore'])
})

// ── merging, and "Add storage and deploy" ────────────────────────────────────

/** status 0: the merge goes through, but its answer is lost on the way back (the connection drops) */
type Answer = { status: number; message?: string; sha?: string }
type Pull = { state: 'open' | 'closed'; merged: boolean; merge_commit_sha: string; head: { sha: string } }

/** A small GitHub for the one-click flow: the merge endpoint answers from a script. */
async function fakeRepo(opts: { merges?: Answer[]; deployed?: boolean; push?: boolean; deny?: RegExp; deleteFails?: boolean; open?: unknown[]; pr12?: Pull } = {}) {
  await sodium.ready
  const kp = sodium.crypto_box_keypair()
  const merges = [...(opts.merges ?? [{ status: 200, sha: 'merge1' }])]
  const calls: { method: string; path: string; body?: any }[] = []
  const secrets = new Map<string, string>()
  // #12 as GET /pulls/12 has it; an open one has a test-merge sha too, as on GitHub
  const pr12: Pull = opts.pr12 ?? { state: 'open', merged: false, merge_commit_sha: 'testmerge', head: { sha: 'commit1' } }
  const json = (status: number, body?: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status })
  const fetchImpl = async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const path = url.replace('https://api.github.com/repos/me/site', '')
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ method, path, body })
    if (opts.deny?.test(`${method} ${path}`)) return json(403, { message: 'Resource not accessible by personal access token' })
    if (method === 'GET' && path === '/pulls?state=open&base=main&per_page=100') return json(200, opts.open ?? [])
    if (method === 'GET' && path === '/pulls/12') return json(200, pr12)
    if (method === 'GET' && path === '') return json(200, { permissions: { push: opts.push ?? true } })
    if (path === '/actions/variables/MSCOMPUTER_TOML') return opts.deployed ? json(200, { value: 'x' }) : json(404, {})
    if (path === '/actions/secrets/MSCOMPUTER_APP_SECRET') return opts.deployed ? json(200, {}) : json(404, {})
    if (path === '/actions/secrets/public-key') return json(200, { key_id: 'k1', key: sodium.to_base64(kp.publicKey, sodium.base64_variants.ORIGINAL) })
    if (method === 'PUT' && path === '/actions/secrets/SHIPYARD_SETUP_TOKEN') {
      secrets.set('SHIPYARD_SETUP_TOKEN', new TextDecoder().decode(sodium.crypto_box_seal_open(sodium.from_base64(body.encrypted_value, sodium.base64_variants.ORIGINAL), kp.publicKey, kp.privateKey)))
      return json(201)
    }
    if (path === '/git/ref/heads/main') return json(200, { object: { sha: 'head1' } })
    if (method === 'GET' && path.startsWith('/contents/')) return json(404, { message: 'Not Found' })
    if (path === '/git/commits/head1') return json(200, { tree: { sha: 'tree0' } })
    if (method === 'POST' && path === '/git/trees') return json(201, { sha: 'tree1' })
    if (method === 'POST' && path === '/git/commits') return json(201, { sha: 'commit1' })
    if (method === 'POST' && path === '/git/refs') return json(201, {})
    if (method === 'POST' && path === '/pulls') return json(201, { html_url: 'https://github.com/me/site/pull/12', number: 12 })
    if (method === 'PUT' && path === '/pulls/12/merge') {
      const a = merges.shift() ?? { status: 500, message: 'no more answers' }
      if (a.status === 0) throw new TypeError('fetch failed')
      return a.status === 200 ? json(200, { sha: a.sha, merged: true }) : json(a.status, { message: a.message })
    }
    if (method === 'DELETE' && path.startsWith('/git/refs/heads/')) return opts.deleteFails ? json(422, { message: 'Reference does not exist' }) : json(204)
    return json(500, { message: `no route ${method} ${path}` })
  }
  return { calls, secrets, fetchImpl, waits: [] as number[] }
}

const storeReport = {
  repo: { owner: 'me', repo: 'site', branch: 'main', url: '' },
  verdict: { kind: 'static' },
  findings: [],
  paths: ['index.html'],
  detection: { mode: 'static', packageManager: 'none', hasLockfile: false, nodeVersion: '22', buildCommand: '', outputDir: '.', workingDir: '.' },
} as unknown as Report
const addStorage = () => storeFix(storeReport, { 'core.mjs': '// core\n', 'client.mjs': '// client\n' }, ['notes'], 'own')

test('merge: squashed and pinned to the commit opened, then its branch is deleted', async () => {
  const f = await fakeRepo()
  const r = await mergePr(repoCaller('me', 'site', TOKEN, f.fetchImpl), { number: 12, branch: 'shipyard/add-storage', sha: 'commit1' })
  assert.deepEqual(r, { merged: true, sha: 'merge1', method: 'squash' })
  assert.deepEqual(f.calls.find((c) => c.method === 'PUT')!.body, { merge_method: 'squash', sha: 'commit1' })
  assert.deepEqual(f.calls.at(-1), { method: 'DELETE', path: '/git/refs/heads/shipyard/add-storage', body: undefined })
})

test('merge: a way the repo switched off moves on to the next — merge commit, then rebase', async () => {
  const f = await fakeRepo({
    merges: [
      { status: 405, message: 'Squash merges are not allowed on this repository.' },
      { status: 405, message: 'Merge commits are not allowed on this repository.' },
      { status: 200, sha: 'rebased1' },
    ],
  })
  const r = await mergePr(repoCaller('me', 'site', TOKEN, f.fetchImpl), { number: 12, branch: 'shipyard/add-storage' })
  assert.deepEqual(r, { merged: true, sha: 'rebased1', method: 'rebase' })
  assert.deepEqual(f.calls.filter((c) => c.method === 'PUT').map((c) => c.body.merge_method), ['squash', 'merge', 'rebase'])
  const none = await fakeRepo({ merges: ['Squash merges', 'Merge commits', 'Rebase merges'].map((w) => ({ status: 405, message: `${w} are not allowed on this repository.` })) })
  const refused = await mergePr(repoCaller('me', 'site', TOKEN, none.fetchImpl), { number: 12, branch: 'b' })
  assert.deepEqual(refused, { merged: false, why: 'refused', message: 'Rebase merges are not allowed on this repository.' })
})

test('merge: “not mergeable yet” and a moved base are tried again after a short wait', async () => {
  const f = await fakeRepo({
    merges: [
      { status: 405, message: 'Pull Request is not mergeable' },
      { status: 405, message: 'Base branch was modified. Review and try the merge again.' },
      { status: 200, sha: 'merge2' },
    ],
  })
  const waits: number[] = []
  const r = await mergePr(repoCaller('me', 'site', TOKEN, f.fetchImpl), { number: 12, branch: 'b' }, { sleep: async (ms) => void waits.push(ms) })
  assert.deepEqual(r, { merged: true, sha: 'merge2', method: 'squash' })
  assert.deepEqual(waits, [1500, 3000])
  const stuck = await fakeRepo({ merges: Array(4).fill({ status: 405, message: 'Pull Request is not mergeable' }) })
  const never = await mergePr(repoCaller('me', 'site', TOKEN, stuck.fetchImpl), { number: 12, branch: 'b' }, { sleep: async () => {} })
  assert.deepEqual(never, { merged: false, why: 'conflict', message: 'Pull Request is not mergeable' })
  assert.equal(stuck.calls.filter((c) => c.method === 'PUT').length, 4)
  assert.ok(!stuck.calls.some((c) => c.method === 'DELETE'), 'an open pull request keeps its branch')
})

test('merge: a branch that needs a review or checks stops there, with the pull request left open', async () => {
  for (const message of [
    'At least 1 approving review is required by reviewers with write access.',
    'Required status check "build" is expected.',
    'Repository rule violations found\n\nWaiting on code owner review from @me.',
  ]) {
    const f = await fakeRepo({ merges: [{ status: 405, message }] })
    const r = await mergePr(repoCaller('me', 'site', TOKEN, f.fetchImpl), { number: 12, branch: 'b' }, { sleep: async () => {} })
    assert.deepEqual(r, { merged: false, why: 'review', message })
    // GitHub is asked once whether it's settled (an open pull request's test-merge sha isn't a merge)
    assert.deepEqual(f.calls.map((c) => `${c.method} ${c.path}`), ['PUT /pulls/12/merge', 'GET /pulls/12'], 'no retries, no branch deleted')
  }
  const moved = await fakeRepo({ merges: [{ status: 409, message: 'Head branch was modified. Review and try the merge again.' }] })
  assert.equal((await mergePr(repoCaller('me', 'site', TOKEN, moved.fetchImpl), { number: 12, branch: 'b', sha: 'x' })).merged, false)
  // anything else is a real error for the caller to explain
  const denied = await fakeRepo({ deny: /PUT \/pulls/ })
  await assert.rejects(mergePr(repoCaller('me', 'site', TOKEN, denied.fetchImpl), { number: 12, branch: 'b' }), /not accessible/)
})

test('merge: a branch that is already gone (or can’t be deleted) doesn’t undo the merge', async () => {
  const f = await fakeRepo({ deleteFails: true })
  const r = await mergePr(repoCaller('me', 'site', TOKEN, f.fetchImpl), { number: 12, branch: 'shipyard/add-storage' })
  assert.equal(r.merged, true)
})

test('one click: access, setup secret, commit, pull request, merge — in that order', async () => {
  const f = await fakeRepo()
  const seen: FixStep[][] = []
  const fix = addStorage()
  const r = await openAndMerge({ owner: 'me', repo: 'site', branch: 'main', token: TOKEN, fix, fetchImpl: f.fetchImpl, sleep: async () => {} }, (s) => seen.push(s))
  assert.equal(r.kind, 'merged')
  assert.ok(r.kind === 'merged' && r.firstDeploy && r.pr.number === 12 && r.pr.branch === 'shipyard/add-storage' && r.pr.sha === 'commit1')
  const last = seen.at(-1)!
  assert.deepEqual(last.map((s) => [s.id, s.state]), [['access', 'done'], ['secret', 'done'], ['commit', 'done'], ['pr', 'done'], ['merge', 'done']])
  assert.equal(last[4].label, 'Merge it into main')
  assert.match(last[2].note!, /^4 files on shipyard\/add-storage\.$/)
  assert.match(last[4].note!, /^Squash-merged as merge1\.$/)
  // each step was "doing" before it was done, one at a time
  const doing = seen.map((s) => s.filter((x) => x.state === 'doing').map((x) => x.id)).filter((d) => d.length)
  assert.deepEqual(doing.flat(), ['access', 'secret', 'commit', 'pr', 'merge'])
  assert.ok(seen.every((s) => s.filter((x) => x.state === 'doing').length <= 1))
  // the setup secret is the token itself, sealed with the repo's key
  assert.equal(f.secrets.get('SHIPYARD_SETUP_TOKEN'), TOKEN)
  const order = f.calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path}`)
  assert.deepEqual(order, ['PUT /actions/secrets/SHIPYARD_SETUP_TOKEN', 'POST /git/trees', 'POST /git/commits', 'POST /git/refs', 'POST /pulls', 'PUT /pulls/12/merge', 'DELETE /git/refs/heads/shipyard/add-storage'])
  const body = f.calls.find((c) => c.path === '/pulls')!.body.body as string
  assert.doesNotMatch(body, /nothing changes until you do/, 'the description doesn’t promise a review that one click skips')
  // written before the merge is tried, so true either way: merged, or held for a review
  assert.doesNotMatch(body, /Merged as soon as it was opened/)
  assert.match(body, /asked Shipyard to merge it right away, which it does when GitHub allows\. Still open\? Then it’s waiting for you: review the diff, then merge it\./)
  assert.ok(!f.calls.some((c) => /\/git\/refs\/heads\/main$/.test(c.path) && c.method !== 'GET'), 'never writes to main directly')
})

test('one click: deployed before → the secret step is skipped; a needed review stops it, and trying again only merges', async () => {
  const f = await fakeRepo({ deployed: true, merges: [{ status: 405, message: 'At least 1 approving review is required by reviewers with write access.' }, { status: 200, sha: 'merge3' }] })
  let steps: FixStep[] = []
  const input = { owner: 'me', repo: 'site', branch: 'main', token: TOKEN, fix: addStorage(), fetchImpl: f.fetchImpl, sleep: async () => {} }
  const r = await openAndMerge(input, (s) => (steps = s))
  assert.ok(r.kind === 'open' && r.why === 'review' && !r.firstDeploy)
  assert.deepEqual(steps.map((s) => s.state), ['done', 'skip', 'done', 'done', 'wait'])
  assert.match(steps[1].note!, /Already deployed before/)
  assert.equal(steps[4].note, 'main needs a review (or checks) first.')
  assert.ok(!f.calls.some((c) => c.path === '/actions/secrets/SHIPYARD_SETUP_TOKEN' && c.method === 'PUT'))
  // once it's approved: the same pull request is merged, nothing new is opened
  const before = f.calls.length
  const again = await openAndMerge({ ...input, resume: { pr: (r as { pr: any }).pr, steps, firstDeploy: false } }, (s) => (steps = s))
  assert.equal(again.kind, 'merged')
  assert.deepEqual(f.calls.slice(before).map((c) => `${c.method} ${c.path}`), ['PUT /pulls/12/merge', 'DELETE /git/refs/heads/shipyard/add-storage'])
  assert.deepEqual(steps.map((s) => s.state), ['done', 'skip', 'done', 'done', 'done'])
})

test('one click: a read-only token stops at the first step; a merge GitHub refuses leaves the pull request open', async () => {
  const ro = await fakeRepo({ push: false })
  let steps: FixStep[] = []
  const r = await openAndMerge({ owner: 'me', repo: 'site', branch: 'main', token: TOKEN, fix: addStorage(), fetchImpl: ro.fetchImpl }, (s) => (steps = s))
  assert.equal(r.kind, 'failed')
  assert.deepEqual(steps.map((s) => s.state), ['error', 'todo', 'todo', 'todo', 'todo'])
  assert.match(steps[0].note!, /only read this repo/)
  assert.ok(!ro.calls.some((c) => c.method !== 'GET'))

  const denied = await fakeRepo({ deny: /^PUT \/pulls\/12\/merge$/ })
  const d = await openAndMerge({ owner: 'me', repo: 'site', branch: 'main', token: TOKEN, fix: addStorage(), fetchImpl: denied.fetchImpl }, (s) => (steps = s))
  assert.ok(d.kind === 'open' && d.why === 'error' && d.pr.url === 'https://github.com/me/site/pull/12')
  assert.equal(steps[4].state, 'error')
  assert.match(d.kind === 'open' ? d.message : '', /can’t merge pull requests here/)
})

// ── settled on GitHub meanwhile, a pull request left open, one that can't be opened ──

const MERGED: Pull = { state: 'closed', merged: true, merge_commit_sha: 'merged9abc', head: { sha: 'commit1' } }
const CLOSED: Pull = { state: 'closed', merged: false, merge_commit_sha: 'testmerge', head: { sha: 'commit1' } }
const opened: OpenedPr = { number: 12, url: 'https://github.com/me/site/pull/12', branch: 'shipyard/add-storage', sha: 'commit1' }
const pull = (number: number, ref: string, sha: string, repo: string | null = 'me/site') => ({ number, html_url: `https://github.com/me/site/pull/${number}`, head: { ref, sha, repo: repo && { full_name: repo } } })

test('merge: merged on GitHub meanwhile — or by a try whose answer got lost — is merged, at once, and its branch deleted', async () => {
  const f = await fakeRepo({ merges: [{ status: 405, message: 'Pull Request is not mergeable' }], pr12: MERGED })
  const waits: number[] = []
  const r = await mergePr(repoCaller('me', 'site', TOKEN, f.fetchImpl), opened, { sleep: async (ms) => void waits.push(ms) })
  assert.deepEqual(r, { merged: true, sha: 'merged9abc', method: null })
  assert.deepEqual(waits, [], 'no waiting on a pull request that is in already')
  assert.deepEqual(f.calls.map((c) => `${c.method} ${c.path}`), ['PUT /pulls/12/merge', 'GET /pulls/12', 'DELETE /git/refs/heads/shipyard/add-storage'])

  // the merge went through but its answer never came back
  const lost = await fakeRepo({ merges: [{ status: 0 }], pr12: MERGED })
  assert.deepEqual(await mergePr(repoCaller('me', 'site', TOKEN, lost.fetchImpl), opened, { sleep: async () => {} }), { merged: true, sha: 'merged9abc', method: null })
  // no answer, and GitHub says it's still open: that's still an error, for the caller to explain
  const gone = await fakeRepo({ merges: [{ status: 0 }] })
  await assert.rejects(mergePr(repoCaller('me', 'site', TOKEN, gone.fetchImpl), opened, { sleep: async () => {} }), /reach GitHub/)
})

test('merge: closed on GitHub without merging is said plainly, not waited on', async () => {
  const f = await fakeRepo({ merges: [{ status: 405, message: 'Pull Request is not mergeable' }], pr12: CLOSED })
  const waits: number[] = []
  const r = await mergePr(repoCaller('me', 'site', TOKEN, f.fetchImpl), opened, { sleep: async (ms) => void waits.push(ms) })
  assert.deepEqual(r, { merged: false, why: 'closed', message: '#12 was closed on GitHub without being merged.' })
  assert.deepEqual(waits, [])
  assert.ok(!f.calls.some((c) => c.method === 'DELETE'), 'a closed pull request keeps its branch (GitHub can reopen it)')
})

test('one click, trying again: merged or closed on GitHub meanwhile is what the merge step says', async () => {
  const resume = { pr: opened, steps: [] as FixStep[], firstDeploy: true }
  let steps: FixStep[] = []
  const first = await fakeRepo({ deployed: true, merges: [{ status: 405, message: 'At least 1 approving review is required by reviewers with write access.' }] })
  const input = { owner: 'me', repo: 'site', branch: 'main', token: TOKEN, fix: addStorage(), sleep: async () => {} }
  await openAndMerge({ ...input, fetchImpl: first.fetchImpl }, (s) => (steps = s))
  resume.steps = steps

  const merged = await fakeRepo({ merges: [{ status: 405, message: 'Pull Request is not mergeable' }], pr12: MERGED })
  const m = await openAndMerge({ ...input, fetchImpl: merged.fetchImpl, resume }, (s) => (steps = s))
  assert.ok(m.kind === 'merged' && m.firstDeploy && m.sha === 'merged9abc')
  assert.deepEqual([steps[4].state, steps[4].note], ['done', 'Merged already, as merged9.'])

  const closed = await fakeRepo({ merges: [{ status: 405, message: 'Pull Request is not mergeable' }], pr12: CLOSED })
  const c = await openAndMerge({ ...input, fetchImpl: closed.fetchImpl, resume }, (s) => (steps = s))
  assert.ok(c.kind === 'closed' && c.pr.number === 12)
  assert.deepEqual([steps[4].state, steps[4].note], ['error', '#12 was closed on GitHub without being merged.'])
})

test('one click: a pull request an earlier click left open is merged — nothing new is committed or opened', async () => {
  const f = await fakeRepo({
    deployed: true,
    open: [
      pull(10, 'shipyard/add-storage', 'fork1', 'them/site'), // a fork's branch of the same name: not ours
      pull(11, 'shipyard/remove-env-files', 'env1'), // another fix
      pull(12, 'shipyard/add-storage', 'commit7'),
    ],
  })
  let steps: FixStep[] = []
  const r = await openAndMerge({ owner: 'me', repo: 'site', branch: 'main', token: TOKEN, fix: addStorage(), fetchImpl: f.fetchImpl, sleep: async () => {} }, (s) => (steps = s))
  assert.ok(r.kind === 'merged' && r.pr.number === 12 && r.pr.sha === 'commit7' && r.pr.url === 'https://github.com/me/site/pull/12')
  assert.deepEqual(steps.map((s) => s.state), ['done', 'skip', 'skip', 'skip', 'done'])
  assert.deepEqual([steps[2].note, steps[3].note], ['The files are on shipyard/add-storage already.', 'Pull request #12 was open already.'])
  assert.deepEqual(f.calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path}`), ['PUT /pulls/12/merge', 'DELETE /git/refs/heads/shipyard/add-storage'])
  assert.deepEqual(f.calls.find((c) => c.method === 'PUT')!.body, { merge_method: 'squash', sha: 'commit7' }, 'pinned to the commit it holds')
  // read at that commit, so the code to use it follows its settings
  assert.ok(f.calls.some((c) => c.method === 'GET' && c.path.endsWith('?ref=commit7')))
})

test('finding the add-storage pull request: its branch, or that with a suffix, in this repo', async () => {
  const f = await fakeRepo({
    open: [
      pull(3, 'shipyard/add-storage', 'a', null), // its fork was deleted
      pull(4, 'shipyard/add-storage-extra-thing', 'b'),
      pull(5, 'feature/add-storage', 'c'),
      pull(6, 'shipyard/add-storage-m3k2x', 'd', 'Me/Site'),
    ],
  })
  const found = await openFixPrFor(repoCaller('me', 'site', TOKEN, f.fetchImpl), 'me', 'site', 'main', addStorage())
  assert.deepEqual(found, { number: 6, url: 'https://github.com/me/site/pull/6', branch: 'shipyard/add-storage-m3k2x', sha: 'd' })
  assert.equal(await openFixPrFor(repoCaller('me', 'site', TOKEN, (await fakeRepo()).fetchImpl), 'me', 'site', 'main', addStorage()), null)
})

test('one click: a pull request that can’t be opened leaves no branch behind', async () => {
  const f = await fakeRepo({ deny: /^POST \/pulls$/ })
  let steps: FixStep[] = []
  const r = await openAndMerge({ owner: 'me', repo: 'site', branch: 'main', token: TOKEN, fix: addStorage(), fetchImpl: f.fetchImpl }, (s) => (steps = s))
  assert.equal(r.kind, 'failed')
  assert.deepEqual(steps.map((s) => s.state), ['done', 'done', 'done', 'error', 'todo'])
  assert.match(steps[3].note!, /Pull requests: write/)
  assert.deepEqual(f.calls.at(-1), { method: 'DELETE', path: '/git/refs/heads/shipyard/add-storage', body: undefined })
})

test('what the merge step says, for each way it ends', () => {
  const at = (m: Parameters<typeof mergeOutcome>[0]) => {
    const o = mergeOutcome(m, opened, 'main', false)
    return [o.state, o.note, o.result.kind]
  }
  assert.deepEqual(at({ merged: true, sha: 'abcdef123', method: 'squash' }), ['done', 'Squash-merged as abcdef1.', 'merged'])
  assert.deepEqual(at({ merged: true, sha: 'abcdef123', method: 'merge' }), ['done', 'Merged as abcdef1.', 'merged'])
  assert.deepEqual(at({ merged: true, sha: 'abcdef123', method: 'rebase' }), ['done', 'Rebased onto main as abcdef1.', 'merged'])
  assert.deepEqual(at({ merged: true, sha: 'abcdef123', method: null }), ['done', 'Merged already, as abcdef1.', 'merged'])
  assert.deepEqual(at({ merged: true, sha: '', method: null }), ['done', 'Merged already.', 'merged'])
  assert.deepEqual(at({ merged: false, why: 'review', message: 'x' }), ['wait', 'main needs a review (or checks) first.', 'open'])
  assert.deepEqual(at({ merged: false, why: 'conflict', message: 'Pull Request is not mergeable' }), ['error', 'GitHub didn’t merge it: Pull Request is not mergeable', 'open'])
  assert.deepEqual(at({ merged: false, why: 'closed', message: '#12 was closed on GitHub without being merged.' }), ['error', '#12 was closed on GitHub without being merged.', 'closed'])
})
