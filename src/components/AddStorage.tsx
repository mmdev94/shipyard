import { Fragment, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { Report } from '../lib/checker/index.ts'
import { readRepoFile } from '../lib/checker/github.ts'
import type { FileChange, Read } from '../lib/fixes.ts'
import { explain, useSession } from '../lib/github/client.ts'
import { ensureSetupSecret, repoCaller } from '../lib/github/deploy.ts'
import { fixSteps, mergeOutcome, openAndMerge, readAtHead, settledOnGitHub, type FixStep, type OneClickFixResult } from '../lib/github/fixpr.ts'
import { href } from '../lib/route'
import { WORKFLOW_PATH } from '../lib/setup'
import { parseCollections, serverSnippet, storeFix, storeKind, storeSnippet, type StoreUse } from '../lib/store.ts'
import { loadStoreFiles } from '../lib/templateFiles.ts'
import type { WorkflowConfig } from '../lib/workflow.ts'
import { zip } from '../lib/zip.ts'
import { Collapse } from './Collapse'
import { ConnectGitHub } from './Connect'
import { CopyButton } from './CopyButton'
import { FixIt } from './FixIt'
import { StepList } from './OneClick'
import { ReportLink } from './Report'

// "Add storage", three ways, in one place (the Storage page and a repo's
// check results): one click opens the pull request and merges it; review
// first shows every file before the pull request; by hand is a zip of the
// same files, with no token at all.

/** A file GitHub didn't send (offline, a hiccup): no reason to say the repo can't take storage. */
class ReadFailed extends Error {}

/** Reads files at the checked commit, like the preview; each one once, and a failed read is tried again next time. */
function checkedReader(report: Report): Read {
  const cache = new Map<string, Promise<string | null>>()
  return (path) => {
    let hit = cache.get(path)
    if (!hit) {
      hit = readRepoFile(report.repo, path).catch(() => {
        cache.delete(path)
        throw new ReadFailed(`Couldn’t read ${path} from GitHub.`)
      })
      cache.set(path, hit)
    }
    return hit
  }
}

const and = (items: string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`)
const WORKFLOW_WORDS = 'the deploy workflow'

function save(bytes: Uint8Array<ArrayBuffer>, name: string) {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }))
  const a = Object.assign(document.createElement('a'), { href: url, download: name })
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function Code({ name, text }: { name: string; text: string }) {
  return (
    <div className="rounded-lg overflow-hidden border border-line">
      <div className="flex items-center justify-between gap-3 border-b border-line bg-bg2 px-4 py-2">
        <span className="t-fine font-mono text-muted">{name}</span>
        <CopyButton text={text} />
      </div>
      <pre className="t-fine overflow-x-auto bg-surface p-4 font-mono text-ink2" data-lenis-prevent>
        {text}
      </pre>
    </div>
  )
}

/** The code the app needs once storage is in: its page's side, and a Node server's two lines. */
function UseIt({ use, title }: { use: StoreUse; title: string }) {
  return (
    <div className="mt-6 space-y-3">
      <p className="t-title text-ink">{title}</p>
      <Code name={use.bundled ? 'in your app’s code' : use.kind === 'node' ? 'in your page' : 'index.html'} text={storeSnippet(use.app, use.modes, use.bundled)} />
      {use.kind === 'node' && (
        <>
          <p className="t-small text-muted">And in your server: the one part Shipyard can’t place for you.</p>
          <Code name="in your server" text={serverSnippet()} />
        </>
      )}
    </div>
  )
}

/** Why storage can't go in, with the way to the whole story. */
function Cant({ reason, fullCheck }: { reason: string; fullCheck?: string }) {
  return (
    <div className="rounded-lg border border-line bg-bg2 px-4 py-3.5">
      <p className="t-small text-ink2">{reason}</p>
      {fullCheck && (
        <a href={fullCheck} className="t-button mt-2.5 inline-block text-accent underline underline-offset-4 hover:text-accentHover">
          See the full check →
        </a>
      )}
    </div>
  )
}

type DryRun = { state: 'busy' } | { state: 'ok'; changes: FileChange[]; use: StoreUse } | { state: 'unknown' } | { state: 'no'; reason: string }
type Download = { state: 'idle' } | { state: 'busy' } | { state: 'done'; name: string; files: number; use: StoreUse } | { state: 'error'; text: string }

/**
 * `fullCheck`: where the repo's whole check is, when this isn't shown on it
 * (the Storage page). On the check page itself it's left out. `onBusy`: told
 * while a pull request is being opened or merged, so the page can hold off
 * anything that would take this away meanwhile (checking another repo).
 * `settings`: the deploy settings as edited on the check page. `shown`: false
 * while the panel it's in is closed.
 */
export function AddStorage({
  report,
  fullCheck,
  onBusy,
  settings,
  shown,
}: {
  report: Report
  fullCheck?: string
  onBusy?: (busy: boolean) => void
  settings?: WorkflowConfig
  shown?: boolean
}) {
  const session = useSession()
  const { owner, repo, branch } = report.repo
  const kind = storeKind(report)
  const canDeploy = report.verdict.kind === 'static' || report.verdict.kind === 'dynamic'
  const firstDeploy = !report.paths.includes(WORKFLOW_PATH)
  const id = useId()

  // the options: what it keeps, who can change an entry
  const [text, setText] = useState('notes')
  const [mode, setMode] = useState<'own' | 'shared'>('own')
  const [optionsOpen, setOptionsOpen] = useState(false)
  const names = parseCollections(text)

  const [lib, setLib] = useState<Record<string, string> | null>(null)
  const [libFailed, setLibFailed] = useState(false)
  useEffect(() => {
    let live = true
    loadStoreFiles().then(
      (files) => live && setLib(files),
      () => live && setLibFailed(true),
    )
    return () => {
      live = false
    }
  }, [])
  const read = useMemo(() => checkedReader(report), [report])
  const fix = useMemo(() => {
    const n = parseCollections(text)
    return lib && n ? storeFix(report, lib, n, mode, settings) : null
  }, [lib, text, mode, report, settings])

  // A dry run at the checked commit before anything is offered: some repos
  // can't take it (a site served by Caddy), and that should show before a click.
  const [dry, setDry] = useState<DryRun>({ state: 'busy' })
  useEffect(() => {
    if (!lib || !kind) return
    let live = true
    const probe = storeFix(report, lib, ['notes'], 'own', settings)
    // the files it looks at, fetched side by side rather than one after another
    for (const p of [WORKFLOW_PATH, ...Object.keys(lib).map((n) => `${probe.use.dir}shipyard-store/${n}`), `${probe.use.dir}store.config.json`]) read(p).catch(() => undefined)
    probe.build(read).then(
      (changes) => live && setDry({ state: 'ok', changes, use: probe.use }),
      (e) => live && setDry(e instanceof ReadFailed ? { state: 'unknown' } : { state: 'no', reason: (e as Error).message }),
    )
    return () => {
      live = false
    }
  }, [lib, kind, report, read, settings])

  // one click
  const [want, setWant] = useState<null | 'start' | 'merge'>(null)
  const [steps, setSteps] = useState<FixStep[] | null>(null)
  const [result, setResult] = useState<OneClickFixResult | null>(null)
  const [used, setUsed] = useState<StoreUse | null>(null)
  const [running, setRunning] = useState(false)
  const busy = useRef(false)
  // review first
  const [reviewKey, setReviewKey] = useState(0)
  const [reviewing, setReviewing] = useState(false)
  const [reviewPr, setReviewPr] = useState<{ url: string; number: number } | null>(null)
  // its pull request is being opened: nothing else starts meanwhile
  const [reviewBusy, setReviewBusy] = useState(false)
  // by hand
  const [dl, setDl] = useState<Download>({ state: 'idle' })

  const working = running || reviewBusy
  useEffect(() => {
    onBusy?.(working)
  }, [working, onBusy])
  useEffect(() => () => onBusy?.(false), [onBusy])
  // The button that started a run is disabled while it goes, then gone (merged, open) or back (failed, closed).
  // When a run the visitor started ends, the focus goes to what's there, so the keyboard isn't left nowhere.
  const resultBox = useRef<HTMLDivElement>(null)
  const oneButton = useRef<HTMLButtonElement>(null)
  const focusNext = useRef(false)
  useEffect(() => {
    if (!result || !focusNext.current) return
    focusNext.current = false
    if (result.kind === 'merged' || result.kind === 'open') resultBox.current?.focus()
    else oneButton.current?.focus()
  }, [result])

  const go = async (token: string, mergeOnly: boolean) => {
    setWant(null)
    if (!fix || busy.current) return
    busy.current = true
    setRunning(true)
    const resume = mergeOnly && result?.kind === 'open' && steps ? { pr: result.pr, steps, firstDeploy: result.firstDeploy } : undefined
    if (!resume) setSteps(fixSteps(owner, repo, branch))
    setResult(null)
    try {
      const r = await openAndMerge({ owner, repo, branch, token, fix, resume }, setSteps)
      // what the pull request set up, for the code to paste (a re-check can't change it now)
      if (r.kind === 'merged' || r.kind === 'open') setUsed({ ...fix.use })
      focusNext.current = true
      setResult(r)
    } finally {
      setRunning(false)
      busy.current = false
    }
  }
  // Clicked before GitHub was connected: it carries on once a token is in, through the form shown for it. Only
  // because of that click — a token pasted elsewhere on the page, or a session from another tab, starts nothing.
  const viaHere = useRef(false)
  const oneClick = (mergeOnly = false) => {
    if (reviewBusy) return
    // one way at a time: an open preview closes
    setReviewKey((k) => k + 1)
    setReviewing(false)
    if (!session) {
      viaHere.current = false
      return setWant(mergeOnly ? 'merge' : 'start')
    }
    void go(session.token, mergeOnly)
  }
  useEffect(() => {
    if (!want || !session) return
    if (viaHere.current) void go(session.token, want === 'merge')
    else setWant(null) // connected some other way: the button is there to press
  }, [want, session]) // eslint-disable-line react-hooks/exhaustive-deps
  // the panel it's in was closed: a click still waiting for GitHub is dropped
  useEffect(() => {
    if (shown === false) setWant(null)
  }, [shown])

  // The check page checks the branch again when it moves (every 30 s while connected): a pull request left open
  // may have been merged or closed on GitHub since. Asked, and shown — never merged from here without a click.
  const commit = report.repo.commit
  const lastCommit = useRef(commit)
  useEffect(() => {
    if (lastCommit.current === commit) return
    lastCommit.current = commit
    if (result?.kind !== 'open' || !session || busy.current) return
    const open = result
    let live = true
    settledOnGitHub(repoCaller(owner, repo, session.token), open.pr.number).then(
      (m) => {
        if (!live || !m || busy.current) return
        const o = mergeOutcome(m, open.pr, branch, open.firstDeploy)
        setSteps((s) => s && s.map((x) => (x.id === 'merge' ? { ...x, state: o.state, note: o.note } : x)))
        // the focus was in the box this replaces (on “Try merging again”, say): it goes to what replaces it, never taken from elsewhere
        focusNext.current = Boolean(resultBox.current?.contains(document.activeElement))
        setResult(o.result)
      },
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [commit]) // eslint-disable-line react-hooks/exhaustive-deps

  const download = async () => {
    if (!fix) return
    if (report.repo.private && !session) {
      setDl({ state: 'error', text: 'This repo is private: connect GitHub so Shipyard can read its files, then download again.' })
      return
    }
    setDl({ state: 'busy' })
    try {
      // the files exactly as the pull request would make them: read at the branch's newest commit when connected
      const changes = await fix.build(session ? await readAtHead(owner, repo, branch, session.token) : read)
      const files = changes.filter((c) => c.after !== null)
      if (!files.length) {
        setDl({ state: 'error', text: 'There’s nothing to add: the repo already has every one of these files.' })
        return
      }
      const name = `${repo}-storage.zip`
      save(zip(files.map((c) => ({ path: c.path, data: c.after! }))), name)
      setDl({ state: 'done', name, files: files.length, use: { ...fix.use } })
    } catch (e) {
      setDl({ state: 'error', text: e instanceof ReadFailed ? `${e.message} Check your connection and try again.` : explain(e, 'read this repo') })
    }
  }

  const engaged = steps !== null || reviewPr !== null || reviewing || dl.state !== 'idle'
  if (!kind) {
    const d = report.detection
    return (
      <Cant
        fullCheck={fullCheck}
        reason={
          report.verdict.kind === 'unsupported'
            ? `${report.verdict.title}. Storage needs an app Shipyard can deploy, so there’s nothing to add it to yet.`
            : `Storage works with static sites and Node servers, and this is a ${d.frameworkLabel} app, which can’t use it yet.`
        }
      />
    )
  }
  if (libFailed) return <p className="t-small text-danger">The storage library didn’t load. Reload the page and try again.</p>
  if (!engaged && dry.state === 'no') return <Cant reason={dry.reason} fullCheck={fullCheck} />
  if (!engaged && (!lib || dry.state === 'busy')) {
    return (
      <p role="status" className="t-small flex items-center gap-2.5 text-muted [overflow-wrap:anywhere]">
        <span aria-hidden className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-accent" />
        Reading {owner}/{repo} to prepare the files…
      </p>
    )
  }

  // the options can't change under a run, or while one waits for GitHub to be connected
  const locked = running || reviewBusy || want !== null || result?.kind === 'merged' || result?.kind === 'open' || reviewPr !== null
  const others = !running && !want && (result === null || result.kind === 'failed' || result.kind === 'closed')
  const doing = steps?.find((s) => s.state === 'doing')
  const failedStep = steps?.find((s) => s.state === 'error')
  // what a screen reader hears as it goes
  const live = running
    ? doing
      ? `${doing.label}…`
      : ''
    : result?.kind === 'merged'
      ? `Storage added: pull request ${result.pr.number} is merged into ${branch}.`
      : result?.kind === 'open'
        ? `Pull request ${result.pr.number} is open, but not merged.`
        : result?.kind === 'closed'
          ? `Pull request ${result.pr.number} was closed on GitHub without being merged.`
          : result?.kind === 'failed'
            ? `Stopped. ${failedStep?.note ?? ''}`
            : want && !session
              ? 'Connect GitHub with the form below. Adding storage carries on by itself once you do.'
              : dl.state === 'done'
                ? `Downloaded ${dl.name}.`
                : dl.state === 'error'
                  ? dl.text
                  : ''

  // what the zip holds, from the dry run when there was one: the workflow is new, or replaces the repo's own
  const dir = dry.state === 'ok' ? dry.use.dir : (fix?.use.dir ?? '')
  const known = dry.state === 'ok' && dry.changes.length > 0
  const flow = known ? dry.changes.find((c) => c.path === WORKFLOW_PATH) : undefined
  const updatesFlow = known ? Boolean(flow && flow.before !== null) : !firstDeploy
  const adds = (
    known
      ? [
          dry.changes.some((c) => c.path.startsWith(`${dir}shipyard-store/`)) && `${dir}shipyard-store/`,
          dry.changes.some((c) => c.path === `${dir}store.config.json`) && `${dir}store.config.json`,
          flow && !updatesFlow && WORKFLOW_WORDS,
        ]
      : [`${dir}shipyard-store/`, `${dir}store.config.json`, !updatesFlow && WORKFLOW_WORDS]
  ).filter((x): x is string => Boolean(x))

  return (
    <div className="space-y-6">
      <p className="t-small max-w-[68ch] text-muted">
        <strong className="text-ink">Everything stored is public</strong>, so no passwords or private data. Up to 16 KB an entry, 1 MB a person and 32 MB in all.
        {kind === 'node' && ' A Node server also needs two lines of its own, shown once it’s in.'}{' '}
        {!fullCheck && (
          <a href={href.store} className="text-accent underline underline-offset-2">
            How it works, and its limits
          </a>
        )}
      </p>

      {/* the options: today's defaults, so the one click needs nothing filled in */}
      <div className="rounded-lg border border-line">
        <button
          type="button"
          onClick={() => setOptionsOpen((o) => !o)}
          aria-expanded={optionsOpen}
          aria-controls={`${id}-options`}
          className="flex w-full items-center justify-between gap-4 rounded-lg px-4 py-3 text-left hover:bg-bg2"
        >
          <span className="min-w-0">
            <span className="t-label block text-ink">Options</span>
            <span className={`t-small mt-0.5 block ${names ? 'text-muted' : 'text-danger'}`}>
              {names ? `Keeps ${and(names)} · ${mode === 'own' ? 'only whoever wrote an entry can change it' : 'anyone can change any entry'}` : 'The collection names need fixing before anything can be added.'}
            </span>
          </span>
          <span aria-hidden className="text-[20px] text-muted">
            {optionsOpen ? '−' : '+'}
          </span>
        </button>
        <Collapse open={optionsOpen}>
          <fieldset id={`${id}-options`} disabled={locked} className="space-y-4 border-t border-line px-4 py-4 disabled:opacity-60">
            <div>
              <label htmlFor={`${id}-keep`} className="t-label block text-ink">
                What will it keep?
              </label>
              <input
                id={`${id}-keep`}
                value={text}
                onChange={(e) => setText(e.target.value)}
                aria-invalid={!names}
                aria-describedby={`${id}-names`}
                spellCheck={false}
                autoComplete="off"
                className="t-small rounded-lg mt-1.5 block w-full max-w-[420px] border border-line bg-surface px-3 py-2 font-mono"
              />
              <p id={`${id}-names`} className={`t-small mt-1 ${names ? 'text-muted' : 'text-danger'}`}>
                {names ? 'Collections, like notes or votes. You can change them later in store.config.json.' : 'Up to 8 different lowercase words, separated by commas.'}
              </p>
            </div>
            <fieldset className="t-small">
              <legend className="t-label text-ink">Who can change an entry?</legend>
              {(
                [
                  ['own', 'Only whoever wrote it', 'comments, votes, scores'],
                  ['shared', 'Anyone', 'a shared board or a counter of the page’s own'],
                ] as const
              ).map(([value, label, eg]) => (
                <label key={value} className="mt-1.5 flex items-baseline gap-2">
                  <input type="radio" name={`${id}-mode`} checked={mode === value} onChange={() => setMode(value)} className="accent-accent" />
                  <span>
                    {label} <span className="text-muted">— {eg}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          </fieldset>
        </Collapse>
      </div>

      {/* 1 · one click: the pull request, merged */}
      {!reviewPr && (
        <div>
          {canDeploy ? (
            !(result?.kind === 'merged' || result?.kind === 'open') && (
              <>
                <button
                  ref={oneButton}
                  type="button"
                  onClick={() => oneClick()}
                  disabled={!fix || running || reviewBusy}
                  className="t-button-lg rounded-lg w-full border border-accent bg-accent px-6 py-3.5 text-white transition-colors hover:bg-accentHover disabled:opacity-60 sm:w-auto"
                >
                  {running ? 'Adding storage…' : result?.kind === 'failed' ? 'Try again' : 'Add storage and deploy'}
                </button>
                <p className="t-small mt-2.5 max-w-[62ch] text-muted [overflow-wrap:anywhere]">
                  Opens a pull request on <span className="t-code text-ink2">{owner}/{repo}</span> and merges it into{' '}
                  <span className="t-code text-ink2">{branch}</span>
                  {firstDeploy
                    ? ', which deploys the app for the first time, with storage. Until that deploy is done, your token is kept as an encrypted repo secret.'
                    : '. The app redeploys with storage.'}
                </p>
              </>
            )
          ) : (
            <p className="t-small rounded-lg border border-warn/40 bg-warnSoft px-4 py-3 text-warnText">
              This repo has problems to fix before it can deploy —{' '}
              {fullCheck ? (
                <a href={fullCheck} className="underline underline-offset-2 hover:text-ink">
                  see the full check
                </a>
              ) : (
                'see the items marked Must fix above'
              )}
              . The other two ways still work.
            </p>
          )}

          {want && !session && (
            // a token connected through this form is what carries the click on
            <div
              className="mt-5 space-y-2.5"
              onSubmit={() => {
                viaHere.current = true
              }}
            >
              <ConnectGitHub owner={owner} title="Connect GitHub to add storage in one click" compact />
              <p className="t-fine">
                Once you connect here, adding storage carries on by itself.{' '}
                <button
                  type="button"
                  onClick={() => {
                    setWant(null)
                    oneButton.current?.focus()
                  }}
                  className="underline underline-offset-2 hover:text-ink"
                >
                  Not now
                </button>
              </p>
            </div>
          )}

          {steps && (
            <div className="mt-5">
              <StepList steps={steps} />
            </div>
          )}

          {result?.kind === 'merged' && (
            <div ref={resultBox} tabIndex={-1} className="rounded-lg mt-4 border border-ok/40 bg-successSoft px-4 py-3.5 outline-none">
              <p className="t-small text-ink">
                <strong>Storage added</strong> —{' '}
                <a href={result.pr.url} target="_blank" rel="noopener" className="underline underline-offset-4 hover:text-accent">
                  #{result.pr.number}
                </a>{' '}
                merged into <span className="t-code">{branch}</span>.{' '}
                {result.firstDeploy ? 'The app’s first deploy is starting, with storage (about 3 minutes).' : 'The app is redeploying with it (about 3 minutes).'}
              </p>
              <a href={href.track(owner, repo)} className="t-button rounded-lg mt-3 inline-flex items-center gap-2 border border-accent bg-accent px-4 py-2.5 text-white hover:bg-accentHover">
                Follow the deploy →
              </a>
            </div>
          )}

          {result?.kind === 'open' && (
            <div ref={resultBox} tabIndex={-1} className="rounded-lg mt-4 border border-warn/40 bg-warnSoft px-4 py-3.5 outline-none">
              <p className="t-small text-ink">
                {result.why === 'review' ? (
                  <>
                    The pull request is open, but <span className="t-code">{branch}</span> needs a review (or checks) before merging.
                  </>
                ) : (
                  <>The pull request is open, but it couldn’t be merged from here. {result.why === 'error' ? result.message : `GitHub says: “${result.message}”`}</>
                )}{' '}
                <a href={result.pr.url} target="_blank" rel="noopener" className="text-accentText underline underline-offset-4 hover:text-ink">
                  Merge #{result.pr.number} on GitHub ↗
                </a>
              </p>
              <p className="t-small mt-1.5 text-muted">
                Merging it {result.firstDeploy ? 'deploys' : 'redeploys'} the app with storage —{' '}
                <a href={href.track(owner, repo)} className="text-accentText underline underline-offset-2 hover:text-ink">
                  follow it in the tracker
                </a>
                .
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
                <button type="button" onClick={() => oneClick(true)} className="t-button rounded-lg border border-line bg-surface px-3.5 py-2 text-ink transition-colors hover:border-ink/30">
                  Try merging again
                </button>
                <span className="t-fine">Merges #{result.pr.number} into {branch}, once GitHub allows it.</span>
              </div>
            </div>
          )}

          {result?.kind === 'failed' && (
            <div className="mt-4 space-y-3">
              <p className="t-fine text-muted">
                Stuck even after following that?{' '}
                <ReportLink preset={{ error: failedStep?.note, details: [`Repo: ${owner}/${repo}`, `Add storage, failed step: ${failedStep?.label ?? '?'}`] }} />
              </p>
              {/* the token may be the problem: here it can be swapped (unless “Try again” already shows a form for it) */}
              {!want && <ConnectGitHub owner={owner} title="Connect GitHub to add storage in one click" compact />}
            </div>
          )}

          {used && (result?.kind === 'merged' || result?.kind === 'open') && <UseIt use={used} title={result.kind === 'merged' ? 'Use it from your page' : 'Once it’s merged, use it from your page'} />}
        </div>
      )}

      {/* 2 · review first: every file, then a pull request to merge on GitHub */}
      {(others || reviewPr) && fix && (
        <div className="border-t border-line pt-6">
          <p className="t-label text-ink">Review first</p>
          <div className="mt-2.5">
            <FixIt
              key={reviewKey}
              fix={fix}
              report={report}
              read={read}
              showHeader={false}
              variant="secondary"
              label="Preview the files, then open a pull request"
              onOpen={() => {
                setWant(null)
                setReviewing(true)
              }}
              onDone={(pr) => {
                setReviewPr(pr)
                setUsed({ ...fix.use })
              }}
              onBusy={setReviewBusy}
              beforePr={async (token) => {
                await ensureSetupSecret(repoCaller(owner, repo, token), token)
              }}
              done={
                <>
                  Merging it {firstDeploy ? 'deploys' : 'redeploys'} the app with storage —{' '}
                  <a href={href.track(owner, repo)} className="text-accentText underline underline-offset-4 hover:text-ink">
                    follow it in the tracker
                  </a>
                  .
                </>
              }
            />
          </div>
          {!reviewing && <p className="t-fine mt-2">Nothing changes in {branch} until you merge it on GitHub.</p>}
          {reviewPr && used && <UseIt use={used} title="Once it’s merged, use it from your page" />}
        </div>
      )}

      {/* 3 · by hand: the same files in a zip, no token needed */}
      {others && !reviewPr && (
        <div className="border-t border-line pt-6">
          <p className="t-label text-ink">By hand</p>
          <button
            type="button"
            onClick={download}
            disabled={!fix || dl.state === 'busy'}
            className="t-button mt-2.5 text-accent underline underline-offset-4 hover:text-accentHover disabled:opacity-60"
          >
            {dl.state === 'busy' ? 'Preparing the zip…' : 'Download the files (.zip)'}
          </button>
          {/* first, when it comes first: the zip's workflow can't set an app up, so a push before that run stops */}
          {firstDeploy && (
            <p className="t-small mt-2 max-w-[68ch] text-muted">
              First deploy?{' '}
              {fullCheck ? (
                <>
                  Deploy it once from{' '}
                  <a href={fullCheck} className="text-accent underline underline-offset-2">
                    its check page
                  </a>{' '}
                  before you push these files
                </>
              ) : (
                'Deploy it once with the steps below before you push these files'
              )}
              ; until then, a push’s run stops at “Setup token missing”.
            </p>
          )}
          <p className={`t-small max-w-[68ch] text-muted ${firstDeploy ? 'mt-1' : 'mt-2'}`}>
            Unzip it in the repo’s root folder — it adds{' '}
            {adds.map((a, i) => (
              <Fragment key={a}>
                {i > 0 && (i === adds.length - 1 ? ' and ' : ', ')}
                {a === WORKFLOW_WORDS ? a : <code className="t-code text-ink2">{a}</code>}
              </Fragment>
            ))}
            {updatesFlow && `, and replaces ${WORKFLOW_WORDS} with one that keeps the data`} — then commit and push.
          </p>
          {dl.state === 'done' && (
            <>
              <p className="t-small mt-3 text-success">
                Downloaded {dl.name}: {dl.files} {dl.files === 1 ? 'file' : 'files'}.
              </p>
              <UseIt use={dl.use} title="Then use it from your page" />
            </>
          )}
          {dl.state === 'error' && <p className="t-small mt-3 text-danger">{dl.text}</p>}
        </div>
      )}

      {/* last, so the spacing above isn't counted for it */}
      <p className="sr-only" aria-live="polite">
        {live}
      </p>
    </div>
  )
}
