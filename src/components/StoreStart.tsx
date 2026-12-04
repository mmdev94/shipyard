import { useEffect, useRef, useState, type FormEvent } from 'react'
import { checkErrorText, checkRepo, GitHubError, parseRepoInput, type Report } from '../lib/checker/index.ts'
import { needsConnect, rateLimitMessage, type RepoRef } from '../lib/checker/github.ts'
import { useSession } from '../lib/github/client.ts'
import { href } from '../lib/route'
import { AddStorage } from './AddStorage'
import { ConnectGitHub } from './Connect'
import { ReportLink } from './Report'

type Check =
  | { state: 'idle' }
  | { state: 'running'; label: string; done: number; total: number }
  | { state: 'done'; report: Report; ref: RepoRef }
  /** connect: connecting GitHub is what would help (a private repo, or GitHub's hourly limit without a token) */
  | { state: 'error'; message: string; ref: RepoRef; connect?: 'private' | 'limit' }

/** ?repo=owner/name on the page's address fills the field in. */
function fromAddress(): string {
  try {
    return new URLSearchParams(window.location.search).get('repo')?.trim() ?? ''
  } catch {
    return ''
  }
}

const atLimit = (e: unknown) => e instanceof GitHubError && e.message === rateLimitMessage(false)

/**
 * "Add storage to a repo", on the Storage page itself: the same check as the
 * home page, then the three ways to add it, right here — no starting over.
 */
export function StoreStart() {
  const session = useSession()
  const [value, setValue] = useState(fromAddress)
  const [error, setError] = useState('')
  const [check, setCheck] = useState<Check>({ state: 'idle' })
  const runId = useRef(0)
  // a pull request being opened or merged below: checking another repo now would hide how it ends
  const [adding, setAdding] = useState(false)

  // with GitHub connected, the check reads with the token (lib/checker): private repos, and 5,000 requests an hour
  const run = (ref: RepoRef) => {
    const id = ++runId.current
    const name = `${ref.owner}/${ref.repo}`
    setCheck({ state: 'running', label: `Asking GitHub about ${name}`, done: 0, total: 0 })
    checkRepo(ref, { onProgress: (done, total) => id === runId.current && setCheck({ state: 'running', label: `Reading ${name}`, done, total }) }).then(
      (report) => id === runId.current && setCheck({ state: 'done', report, ref }),
      (e) => id === runId.current && setCheck({ state: 'error', message: checkErrorText(e), ref, connect: needsConnect(e) ? 'private' : atLimit(e) ? 'limit' : undefined }),
    )
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (adding) return
    const ref = parseRepoInput(value)
    if (!ref) {
      setError('That doesn’t look like a GitHub repo. Try owner/repo or a github.com link.')
      return
    }
    setError('')
    run(ref)
  }

  // the error said connecting would help, and now it's connected: check again
  const waiting = check.state === 'error' && check.connect ? check.ref : null
  useEffect(() => {
    if (waiting && session) run(waiting)
  }, [waiting, session]) // eslint-disable-line react-hooks/exhaustive-deps

  const busy = check.state === 'running'
  // one place a screen reader hears how the check goes (the file count would be too chatty)
  const announce =
    check.state === 'running'
      ? `${check.label}…`
      : check.state === 'done'
        ? check.report.detection.store
          ? `${check.report.repo.owner}/${check.report.repo.repo} already has Shipyard Store.`
          : `Checked ${check.report.repo.owner}/${check.report.repo.repo}.`
        : ''
  return (
    <div data-reveal className="rounded-xl mt-9 border border-line bg-surface p-5 shadow-card md:p-6">
      <p className="sr-only" aria-live="polite">
        {announce}
      </p>
      <form onSubmit={submit} noValidate>
        <label htmlFor="store-repo" className="t-title block text-ink">
          Add storage to a repo
        </label>
        <p id="store-repo-hint" className="t-small mt-1 text-muted">
          Shipyard checks it first, then adds storage in one click, as a pull request you review, or as files to add yourself.
        </p>
        <div className="mt-4 flex flex-col gap-2 sm:flex-row">
          <input
            id="store-repo"
            value={value}
            onChange={(e) => {
              setValue(e.target.value)
              setError('')
            }}
            placeholder="owner/repo or a GitHub link"
            autoComplete="off"
            spellCheck={false}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? 'store-repo-error' : adding ? 'store-repo-wait' : 'store-repo-hint'}
            className="t-body rounded-lg min-w-0 flex-1 border border-line bg-surface px-3.5 py-2.5 font-mono text-ink placeholder:text-muted/70 focus:border-accent"
          />
          <button type="submit" disabled={busy || adding} className="t-button-lg rounded-lg shrink-0 border border-accent bg-accent px-5 py-2.5 text-white hover:bg-accentHover disabled:opacity-60">
            {busy ? 'Checking…' : 'Continue'}
          </button>
        </div>
        {adding && (
          <p id="store-repo-wait" className="t-fine mt-2">
            Another repo can be checked once this one is done.
          </p>
        )}
        {error && (
          <p id="store-repo-error" role="alert" className="t-small mt-2 text-danger">
            {error}
          </p>
        )}
      </form>

      {check.state === 'running' && (
        <div className="mt-5">
          <p className="t-fine font-mono text-muted [overflow-wrap:anywhere]">
            {check.label}
            {check.total ? ` — ${check.done} of ${check.total} files` : '…'}
          </p>
          <div className="mt-2 h-[3px] overflow-hidden bg-line">
            <div className="h-full bg-accent transition-[width] duration-200" style={{ width: check.total ? `${(check.done / check.total) * 100}%` : '12%' }} />
          </div>
        </div>
      )}

      {check.state === 'error' && (
        <div className="mt-5 space-y-4">
          <p role="alert" className="t-small rounded-lg border border-dangerLine bg-dangerSoft px-4 py-3 text-danger">
            {check.message} <ReportLink preset={{ error: check.message, details: [`Repo: ${check.ref.owner}/${check.ref.repo}`, 'Page: Storage'] }} className="text-danger" />
          </p>
          {check.connect && !session && (
            <ConnectGitHub
              owner={check.ref.owner}
              title={check.connect === 'private' ? 'Private repo? Connect GitHub to check it' : 'Connect GitHub to raise the limit to 5,000 an hour'}
              compact
            />
          )}
        </div>
      )}

      {check.state === 'done' && (
        <Checked key={`${check.report.repo.owner}/${check.report.repo.repo}@${check.report.repo.commit ?? ''}`} report={check.report} askedBranch={check.ref.branch} onBusy={setAdding} />
      )}
    </div>
  )
}

/** After the check: storage already there, or the ways to add it (AddStorage says when it can't). */
function Checked({ report, askedBranch, onBusy }: { report: Report; askedBranch?: string; onBusy: (busy: boolean) => void }) {
  const { owner, repo, branch, commit } = report.repo
  // the branch only when one was asked for: the plain link checks the default branch
  const fullCheck = href.check(owner, repo, askedBranch)
  return (
    <div data-reveal className="mt-6 border-t border-line pt-6">
      {/* names can be longer than a phone is wide, with nowhere to break: they break anywhere rather than run out */}
      <p className="t-small mb-5 text-muted [overflow-wrap:anywhere]">
        Checked{' '}
        <a href={report.repo.url} target="_blank" rel="noopener" className="t-code text-ink2 hover:text-accent">
          {owner}/{repo}
        </a>{' '}
        at <span className="t-code text-ink2">{branch}</span>
        {commit ? <span className="t-code"> · {commit.slice(0, 7)}</span> : null}.
      </p>
      {report.detection.store ? (
        <div className="rounded-lg border border-ok/40 bg-successSoft px-4 py-3.5">
          <p className="t-small text-ink [overflow-wrap:anywhere]">
            <span className="t-code">{owner}/{repo}</span> already has Shipyard Store.
          </p>
          <a href={href.track(owner, repo)} className="t-button mt-2.5 inline-block text-accentText underline underline-offset-4 hover:text-ink">
            Open its tracker →
          </a>
        </div>
      ) : (
        <AddStorage report={report} fullCheck={fullCheck} onBusy={onBusy} />
      )}
    </div>
  )
}
