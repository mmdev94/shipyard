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

/** Reads files as they are at the branch's newest commit, through the API with the token. */
export async function headReader(call: RepoCall, branch: string): Promise<{ head: string; read: Read }> {
  const ref = await call<{ object: { sha: string } }>('GET', `/git/ref/heads/${encodeURIComponent(branch)}`)
  const head = ref.object.sha
  const read = async (path: string) => {
    const f = await call<{ content?: string; encoding?: string } | null>('GET', `/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${head}`, undefined, true)
    return f?.content !== undefined && f.encoding === 'base64' ? fromBase64(f.content) : null
  }
  return { head, read }
}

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
  | { merged: true; sha: string; method: MergeMethod }
  /**
   * Not merged, and the pull request stays open: `review` — the branch needs
   * a review or required checks first; `conflict` — GitHub still says it
   * can't be merged; `moved` — someone pushed to its branch meanwhile;
   * `refused` — the repo allows none of the three ways of merging.
   */
  | { merged: false; why: 'review' | 'conflict' | 'moved' | 'refused'; message: string }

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
  let refused = ''
  for (const method of ['squash', 'merge', 'rebase'] as const) {
    for (let attempt = 1; ; attempt++) {
      try {
        const r = await call<{ sha: string }>('PUT', `/pulls/${pr.number}/merge`, { merge_method: method, ...(pr.sha ? { sha: pr.sha } : {}) })
        // a repo set to delete merged branches has done it already; either way it's no loss
        await call('DELETE', `/git/refs/heads/${pr.branch.split('/').map(encodeURIComponent).join('/')}`).catch(() => undefined)
        return { merged: true, sha: r.sha, method }
      } catch (e) {
        const status = (e as { status?: number }).status
        const message = e instanceof Error ? e.message : String(e)
        if (status === 405 && METHOD_OFF.test(message)) {
          // this way of merging is switched off for the repo: the next one
          refused = message
          break
        }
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
  | { kind: 'open'; pr: OpenedPr; why: Exclude<MergeResult, { merged: true }>['why'] | 'error'; message: string; firstDeploy: boolean }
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
const MERGED_LINE = 'Merged as soon as it was opened, as the person who opened it asked. The diff stays here to read.'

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
      const c = await commitFix(call, branch, fix)
      set('commit', 'done', `${c.changes.length} ${c.changes.length === 1 ? 'file' : 'files'} on ${c.branch}.`)

      current = 'pr'
      set('pr', 'doing')
      const body = fix.prBody.includes(REVIEW_LINE) ? fix.prBody.replace(REVIEW_LINE, MERGED_LINE) : `${fix.prBody}\n\n${MERGED_LINE}`
      const opened = await openPr(call, fix, c.branch, branch, body)
      pr = { number: opened.number, url: opened.html_url, branch: c.branch, sha: c.sha }
      set('pr', 'done', `Pull request #${pr.number}.`)
    } catch (e) {
      set(current, 'error', explain(e, NEED[current]))
      return { kind: 'failed' }
    }
  }

  set('merge', 'doing')
  try {
    const m = await mergePr(call, pr, { sleep: input.sleep })
    if (m.merged) {
      const short = m.sha.slice(0, 7)
      set('merge', 'done', m.method === 'squash' ? `Squash-merged as ${short}.` : m.method === 'merge' ? `Merged as ${short}.` : `Rebased onto ${branch} as ${short}.`)
      return { kind: 'merged', pr, sha: m.sha, firstDeploy }
    }
    if (m.why === 'review') set('merge', 'wait', `${branch} needs a review (or checks) first.`)
    else set('merge', 'error', `GitHub didn’t merge it: ${m.message}`)
    return { kind: 'open', pr, why: m.why, message: m.message, firstDeploy }
  } catch (e) {
    const message = explain(e, NEED.merge)
    set('merge', 'error', message)
    return { kind: 'open', pr, why: 'error', message, firstDeploy }
  }
}
