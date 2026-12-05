// Opens a "Fix it for me" pull request: reads the files at the branch's
// current head (so the fix never reverts newer edits), applies the fix, and
// commits it on a new branch with one tree — then opens the PR. Nothing lands
// on the default branch until someone merges it.
//
// "Add storage and deploy" (openAndMerge) is the same pull request, merged at
// once because the visitor asked for exactly that: the merge is a push to the
// branch, so the deploy workflow runs and the app comes back with storage.
import { explain, type FetchLike } from './client.ts'
import { ensureSetupSecret, fromBase64, repoCaller, type RepoCall, type Step } from './deploy.ts'
import type { FileChange, Fix, Read } from '../fixes.ts'

export interface FixPrInput {
  owner: string
  repo: string
  /** the branch the check ran on — the PR targets it */
  branch: string
  token: string
  fix: Fix
  fetchImpl?: FetchLike
}

export interface FixPrResult {
  url: string
  number: number
  changes: FileChange[]
  /** the pull request's own branch, and the commit on it */
  branch: string
  sha: string
}

/** Stops with a plain reason unless the token can commit to the repo. */
export async function checkWriteAccess(call: RepoCall, owner: string, repo: string): Promise<void> {
  const meta = await call<{ permissions?: { push?: boolean }; archived?: boolean } | null>('GET', '', undefined, true)
  if (!meta) throw new Error(`The token can’t see ${owner}/${repo}. Give it access to this repo.`)
  if (meta.archived) throw new Error('This repo is archived, so nothing can be committed to it.')
  if (meta.permissions && meta.permissions.push === false) {
    throw new Error('The token can only read this repo. Pull requests from Shipyard need write access (you can fork it and check the fork instead).')
  }
}

/** Reads files as they are at one commit, through the API with the token. */
const readerAt =
  (call: RepoCall, sha: string): Read =>
  async (path) => {
    const f = await call<{ content?: string; encoding?: string } | null>('GET', `/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${sha}`, undefined, true)
    return f?.content !== undefined && f.encoding === 'base64' ? fromBase64(f.content) : null
  }

/** Reads files as they are at the branch's newest commit, through the API with the token. */
export async function headReader(call: RepoCall, branch: string): Promise<{ head: string; read: Read }> {
  const ref = await call<{ object: { sha: string } }>('GET', `/git/ref/heads/${encodeURIComponent(branch)}`)
  const head = ref.object.sha
  return { head, read: readerAt(call, head) }
}

const branchRef = (branch: string) => `/git/refs/heads/${branch.split('/').map(encodeURIComponent).join('/')}`

/** The files as a pull request made now would read them (for "Download the files"). */
export async function readAtHead(owner: string, repo: string, branch: string, token: string, fetchImpl?: FetchLike): Promise<Read> {
  return (await headReader(repoCaller(owner, repo, token, fetchImpl), branch)).read
}

/** Applies the fix to the branch's newest commit and commits it, as one tree, on a new branch. */
export async function commitFix(call: RepoCall, branch: string, fix: Fix): Promise<{ branch: string; sha: string; changes: FileChange[] }> {
  const { head, read } = await headReader(call, branch)
  const changes = await fix.build(read)
  if (!changes.length) throw new Error('There’s nothing left to change — it looks fixed already. Re-check the repo.')

  const base = await call<{ tree: { sha: string } }>('GET', `/git/commits/${head}`)
  const tree = await call<{ sha: string }>('POST', '/git/trees', {
    base_tree: base.tree.sha,
    tree: changes.map((c) =>
      c.after === null ? { path: c.path, mode: '100644', type: 'blob', sha: null } : { path: c.path, mode: '100644', type: 'blob', content: c.after },
    ),
  })
  const commit = await call<{ sha: string }>('POST', '/git/commits', {
    message: `${fix.prTitle} (Shipyard)`,
    tree: tree.sha,
    parents: [head],
  })

  // a branch per fix; if an earlier one is still around, add a suffix rather than overwrite it
  let name = `shipyard/${fix.id}`
  try {
    await call('POST', '/git/refs', { ref: `refs/heads/${name}`, sha: commit.sha })
  } catch (e) {
    if ((e as { status?: number }).status !== 422) throw e
    name = `shipyard/${fix.id}-${Date.now().toString(36)}`
    await call('POST', '/git/refs', { ref: `refs/heads/${name}`, sha: commit.sha })
  }
  return { branch: name, sha: commit.sha, changes }
}

const openPr = (call: RepoCall, fix: Fix, head: string, base: string, body = fix.prBody) =>
  call<{ html_url: string; number: number }>('POST', '/pulls', { title: fix.prTitle, head, base, body })

export async function openFixPr({ owner, repo, branch, token, fix, fetchImpl }: FixPrInput): Promise<FixPrResult> {
  const call = repoCaller(owner, repo, token, fetchImpl)
  await checkWriteAccess(call, owner, repo)
  const c = await commitFix(call, branch, fix)
  // after the build: a fix may write its description from what it read
  const pr = await openPr(call, fix, c.branch, branch)
  return { url: pr.html_url, number: pr.number, changes: c.changes, branch: c.branch, sha: c.sha }
}

// ── merging ──────────────────────────────────────────────────────────────────

export type MergeMethod = 'squash' | 'merge' | 'rebase'
export type MergeResult =
  /** `method` null: it was merged already — on GitHub, or by an earlier try whose answer got lost */
  | { merged: true; sha: string; method: MergeMethod | null }
  /**
   * Not merged, and the pull request stays open: `review` — the branch needs
   * a review or required checks first; `conflict` — GitHub still says it
   * can't be merged; `moved` — someone pushed to its branch meanwhile;
   * `refused` — the repo allows none of the three ways of merging.
   * Or `closed`: it was closed on GitHub without being merged.
   */
  | { merged: false; why: 'review' | 'conflict' | 'moved' | 'refused' | 'closed'; message: string }

/**
 * Whether a pull request is settled on GitHub: merged (by anyone, anywhere)
 * or closed without merging. Null while it's still open. Only reads.
 */
export async function settledOnGitHub(call: RepoCall, number: number): Promise<MergeResult | null> {
  const pr = await call<{ state?: string; merged?: boolean; merged_at?: string | null; merge_commit_sha?: string | null }>('GET', `/pulls/${number}`)
  // an open pull request has a merge_commit_sha too (GitHub's test merge): only `merged` says it's in
  if (pr.merged || pr.merged_at) return { merged: true, sha: pr.merge_commit_sha ?? '', method: null }
  if (pr.state === 'closed') return { merged: false, why: 'closed', message: `#${number} was closed on GitHub without being merged.` }
  return null
}

// GitHub's 405 answers, by what they mean for us
const METHOD_OFF = /not allowed/i
const NOT_YET = /not mergeable|base branch was modified/i
const NEEDS_PERSON = /review|approv|status check|code owner|merge queue|rule violation|protected branch|signature/i

/**
 * Merges a pull request: squashed into one commit when the repo allows it,
 * else a merge commit, else a rebase. Pinned to the commit we opened (`sha`),
 * so a push to the branch meanwhile is never merged unseen. Then deletes the
 * pull request's branch, which has done its job.
 */
export async function mergePr(
  call: RepoCall,
  pr: { number: number; branch: string; sha?: string },
  opts: { sleep?: (ms: number) => Promise<void>; tries?: number } = {},
): Promise<MergeResult> {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  const tries = opts.tries ?? 4
  // a repo set to delete merged branches has done it already; either way it's no loss
  const dropBranch = () => call('DELETE', branchRef(pr.branch)).catch(() => undefined)
  // GitHub's "no" (or no answer at all) can also mean it's settled already: merged on GitHub (or by a try whose
  // answer got lost), or closed there. Asked the first time, so that's never waited on or reported as still open.
  let asked = false
  const settled = async () => {
    if (asked) return null
    asked = true
    const now = await settledOnGitHub(call, pr.number).catch(() => null)
    if (now?.merged) await dropBranch()
    return now
  }
  let refused = ''
  for (const method of ['squash', 'merge', 'rebase'] as const) {
    for (let attempt = 1; ; attempt++) {
      try {
        const r = await call<{ sha: string }>('PUT', `/pulls/${pr.number}/merge`, { merge_method: method, ...(pr.sha ? { sha: pr.sha } : {}) })
        await dropBranch()
        return { merged: true, sha: r.sha, method }
      } catch (e) {
        const status = (e as { status?: number }).status
        const message = e instanceof Error ? e.message : String(e)
        if (status === 405 && METHOD_OFF.test(message)) {
          // this way of merging is switched off for the repo: the next one
          refused = message
          break
        }
        const now = await settled()
        if (now) return now
        // before the review test: "Base branch was modified. Review and try the merge again." is only a race
        if (status === 405 && NOT_YET.test(message)) {
          // GitHub works out whether a new pull request can merge in the background: give it a moment
          if (attempt < tries) {
            await sleep(1500 * attempt)
            continue
          }
          return { merged: false, why: 'conflict', message }
        }
        if (status === 405 && NEEDS_PERSON.test(message)) return { merged: false, why: 'review', message }
        if (status === 409) return { merged: false, why: 'moved', message }
        throw e
      }
    }
  }
  return { merged: false, why: 'refused', message: refused }
}

// ── one click: open it and merge it ──────────────────────────────────────────

export type FixStepId = 'access' | 'secret' | 'commit' | 'pr' | 'merge'
export type FixStep = Step<FixStepId>

export interface OpenedPr {
  number: number
  url: string
  branch: string
  sha: string
}

export type OneClickFixResult =
  | { kind: 'merged'; pr: OpenedPr; sha: string; firstDeploy: boolean }
  /** partial success: the pull request is open on GitHub, but not merged */
  | { kind: 'open'; pr: OpenedPr; why: Exclude<Exclude<MergeResult, { merged: true }>['why'], 'closed'> | 'error'; message: string; firstDeploy: boolean }
  /** it was closed on GitHub without being merged: nothing changed, and a new one can be opened */
  | { kind: 'closed'; pr: OpenedPr; firstDeploy: boolean }
  /** a step before the pull request failed; the steps say which and why */
  | { kind: 'failed' }

export function fixSteps(owner: string, repo: string, branch: string): FixStep[] {
  return [
    { id: 'access', label: `Check access to ${owner}/${repo}`, state: 'todo' },
    { id: 'secret', label: 'Set up the first deploy', state: 'todo' },
    { id: 'commit', label: 'Commit the files on a new branch', state: 'todo' },
    { id: 'pr', label: 'Open the pull request', state: 'todo' },
    { id: 'merge', label: `Merge it into ${branch}`, state: 'todo' },
  ]
}

// what each step needs from the token, for explain()
const NEED: Record<FixStepId, string> = {
  access: 'read this repo',
  secret: 'manage this repo’s Actions secrets and variables',
  commit: 'commit files here (it needs Contents and Workflows: write)',
  pr: 'open a pull request here (it needs Pull requests: write)',
  merge: 'merge pull requests here (it needs Contents, Pull requests and Workflows: write)',
}

const REVIEW_LINE = 'Review the diff before merging — nothing changes until you do.'
// written before the merge is tried, so it has to be true either way: merged, or held for a review or checks
const ONE_CLICK_LINE = 'The person who opened this asked Shipyard to merge it right away, which it does when GitHub allows. Still open? Then it’s waiting for you: review the diff, then merge it.'

/**
 * A pull request for this fix that an earlier click opened and is still open
 * (it waited for a review or checks), so a second click merges that one
 * instead of opening another. Its branch is shipyard/<fix id>, or that with a
 * suffix, in this repo (not a fork's).
 */
export async function openFixPrFor(call: RepoCall, owner: string, repo: string, branch: string, fix: Fix): Promise<OpenedPr | null> {
  type Pull = { number: number; html_url: string; head: { ref: string; sha: string; repo: { full_name: string } | null } }
  const open = await call<Pull[]>('GET', `/pulls?state=open&base=${encodeURIComponent(branch)}&per_page=100`)
  const ours = new RegExp(`^shipyard/${fix.id.replace(/[^\w-]/g, '\\$&')}(-[a-z0-9]+)?$`)
  const p = open.find((x) => ours.test(x.head.ref) && x.head.repo?.full_name.toLowerCase() === `${owner}/${repo}`.toLowerCase())
  return p ? { number: p.number, url: p.html_url, branch: p.head.ref, sha: p.head.sha } : null
}

/** What a merge (or a look at the pull request) comes to: the merge step's state and note, and the result. */
export function mergeOutcome(m: MergeResult, pr: OpenedPr, branch: string, firstDeploy: boolean): { state: FixStep['state']; note: string; result: OneClickFixResult } {
  if (m.merged) {
    const short = m.sha.slice(0, 7)
    const note =
      m.method === null
        ? `Merged already${short ? `, as ${short}` : ''}.`
        : m.method === 'squash'
          ? `Squash-merged as ${short}.`
          : m.method === 'merge'
            ? `Merged as ${short}.`
            : `Rebased onto ${branch} as ${short}.`
    return { state: 'done', note, result: { kind: 'merged', pr, sha: m.sha, firstDeploy } }
  }
  if (m.why === 'closed') return { state: 'error', note: m.message, result: { kind: 'closed', pr, firstDeploy } }
  const result: OneClickFixResult = { kind: 'open', pr, why: m.why, message: m.message, firstDeploy }
  return m.why === 'review' ? { state: 'wait', note: `${branch} needs a review (or checks) first.`, result } : { state: 'error', note: `GitHub didn’t merge it: ${m.message}`, result }
}

export interface OneClickFixInput {
  owner: string
  repo: string
  branch: string
  token: string
  fix: Fix
  fetchImpl?: FetchLike
  sleep?: (ms: number) => Promise<void>
  /** a pull request an earlier attempt opened but couldn't merge: only merge it, don't open another */
  resume?: { pr: OpenedPr; steps: FixStep[]; firstDeploy: boolean }
}

/**
 * Check access → save the one-time setup secret (first deploy only) → commit
 * the fix on a new branch → open the pull request → merge it. Each step is
 * reported as it goes. A merge that has to wait for a person isn't a failure:
 * the pull request is open, and the result says so.
 */
export async function openAndMerge(input: OneClickFixInput, onUpdate: (steps: FixStep[]) => void): Promise<OneClickFixResult> {
  const { owner, repo, branch, token, fix, fetchImpl } = input
  const steps = input.resume ? input.resume.steps.map((s) => ({ ...s })) : fixSteps(owner, repo, branch)
  const set = (id: FixStepId, state: FixStep['state'], note?: string) => {
    const s = steps.find((x) => x.id === id)!
    s.state = state
    s.note = note
    onUpdate(steps.map((x) => ({ ...x })))
  }
  const call = repoCaller(owner, repo, token, fetchImpl)
  let pr = input.resume?.pr
  let firstDeploy = input.resume?.firstDeploy ?? false

  if (!pr) {
    let current: FixStepId = 'access'
    let made: { branch: string } | null = null
    try {
      set('access', 'doing')
      await checkWriteAccess(call, owner, repo)
      set('access', 'done')

      current = 'secret'
      set('secret', 'doing')
      const secret = await ensureSetupSecret(call, token)
      firstDeploy = secret.state === 'done'
      set('secret', secret.state, secret.note)

      current = 'commit'
      set('commit', 'doing')
      // An earlier click's pull request still open (it waited for a review)? Merge that one, not a second. If the
      // token can't list pull requests, it can't open one either: the step that opens it says so.
      const waiting = await openFixPrFor(call, owner, repo, branch, fix).catch(() => null)
      if (waiting) {
        // what it holds, so the code to use it follows its settings rather than today's options
        await fix.build(readerAt(call, waiting.sha))
        set('commit', 'skip', `The files are on ${waiting.branch} already.`)
        current = 'pr'
        set('pr', 'skip', `Pull request #${waiting.number} was open already.`)
        pr = waiting
      } else {
        const c = await commitFix(call, branch, fix)
        made = c
        set('commit', 'done', `${c.changes.length} ${c.changes.length === 1 ? 'file' : 'files'} on ${c.branch}.`)

        current = 'pr'
        set('pr', 'doing')
        const body = fix.prBody.includes(REVIEW_LINE) ? fix.prBody.replace(REVIEW_LINE, ONE_CLICK_LINE) : `${fix.prBody}\n\n${ONE_CLICK_LINE}`
        const opened = await openPr(call, fix, c.branch, branch, body)
        pr = { number: opened.number, url: opened.html_url, branch: c.branch, sha: c.sha }
        set('pr', 'done', `Pull request #${pr.number}.`)
      }
    } catch (e) {
      set(current, 'error', explain(e, NEED[current]))
      // the branch made for a pull request that couldn't be opened: nothing points at it, so it isn't left behind
      if (current === 'pr' && made) await call('DELETE', branchRef(made.branch)).catch(() => undefined)
      return { kind: 'failed' }
    }
  }

  set('merge', 'doing')
  try {
    const o = mergeOutcome(await mergePr(call, pr, { sleep: input.sleep }), pr, branch, firstDeploy)
    set('merge', o.state, o.note)
    return o.result
  } catch (e) {
    const message = explain(e, NEED.merge)
    set('merge', 'error', message)
    return { kind: 'open', pr, why: 'error', message, firstDeploy }
  }
}
