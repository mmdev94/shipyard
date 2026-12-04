import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { checkSnapshot, GitHubError, parseRepoInput, type Report, type RepoSnapshot } from './lib/checker/index.ts'
import { diffFindings, type Recheck } from './lib/recheck.ts'
import { fetchSnapshot, headCommit, needsConnect } from './lib/checker/github.ts'
import { useSession } from './lib/github/client.ts'
import { Outlet, useRouterState } from '@tanstack/react-router'
import { href, scrollToSection, useShownRoute } from './lib/route'
import { Nav } from './components/Nav'
import { Hero } from './components/Hero'
import { RecheckBar } from './components/Recheck'
import { Features } from './components/Features'
import { Statement } from './components/Statement'
import { Guide } from './components/Guide'
import { Gallery } from './components/Gallery'
import { Faq } from './components/Faq'
import { ConversionPanel } from './components/ConversionPanel'
import { ActivityDrawer } from './components/Activity'
import { ConnectGitHub } from './components/Connect'
import { ChannelBanner } from './components/ChannelBanner'
import { ChunkBoundary } from './components/ChunkBoundary'
import { importWithRetry } from './lib/loadCode'
import { ReportButton, ReportDialog, ReportLink } from './components/Report'
import { PanelSkeleton } from './components/Skeleton'

// A page's styles are fetched ahead as a hint; if that fails, carry on (the
// page still works, and the next visit fetches them again). A failed import
// is left to throw, so importWithRetry can try it again (lib/loadCode).
if (typeof window !== 'undefined')
  window.addEventListener('vite:preloadError', (e) => {
    if (/Unable to preload CSS/.test(String((e as Event & { payload?: Error }).payload?.message))) e.preventDefault()
  })

// the results panel loads on demand: the home page doesn't need it until a check is done
const Results = lazy(() => importWithRetry(() => import('./components/Results'), 'Results').then((c) => ({ default: c })))

const FRAME = 'relative overflow-x-clip'
const STACK = `${FRAME} [&>section:not(:last-child)]:border-b [&>section]:border-line`

type Check =
  | { state: 'idle' }
  | { state: 'running'; label: string; done: number; total: number }
  | { state: 'done'; report: Report }
  | { state: 'error'; message: string; connect?: boolean }

const WATCH_EVERY = 30_000
const WATCH_FOR = 30 * 60_000

function useChecker(input: string | undefined) {
  const session = useSession()
  const [check, setCheck] = useState<Check>({ state: 'idle' })
  const [attempt, setAttempt] = useState(0)
  const [recheck, setRecheck] = useState<Recheck | null>(null)
  const snap = useRef<RepoSnapshot | null>(null)
  const appDir = useRef<string | undefined>(undefined)
  const runId = useRef(0)
  const busy = useRef(false)

  const run = async (s: RepoSnapshot, dir: string | undefined, id: number, quiet = false) => {
    if (!quiet) setCheck({ state: 'running', label: `Reading ${s.owner}/${s.repo}`, done: 0, total: 0 })
    const report = await checkSnapshot(s, {
      appDir: dir,
      onProgress: (done, total) => !quiet && id === runId.current && setCheck({ state: 'running', label: `Reading ${s.owner}/${s.repo}`, done, total }),
    })
    if (id === runId.current) setCheck({ state: 'done', report })
    return report
  }

  useEffect(() => {
    setRecheck(null)
    appDir.current = undefined
    if (!input) {
      setCheck({ state: 'idle' })
      return
    }
    const ref = parseRepoInput(input)
    if (!ref) {
      setCheck({ state: 'error', message: 'That doesn’t look like a GitHub repo.' })
      return
    }
    const id = ++runId.current
    void import('./components/Results') // fetch the results panel while GitHub answers
    setCheck({ state: 'running', label: `Asking GitHub about ${ref.owner}/${ref.repo}`, done: 0, total: 0 })
    fetchSnapshot(ref)
      .then((s) => {
        if (id !== runId.current) return
        snap.current = s
        return run(s, undefined, id)
      })
      .catch((e) => {
        if (id !== runId.current) return
        setCheck({ state: 'error', message: errorText(e), connect: needsConnect(e) })
      })
  }, [input, attempt])

  // a private repo the visitor wasn't connected for: check again once they connect
  const waiting = check.state === 'error' && check.connect
  useEffect(() => {
    if (waiting && session) setAttempt((a) => a + 1)
  }, [waiting, session])

  const pickApp = (dir: string | undefined) => {
    appDir.current = dir
    if (snap.current) run(snap.current, dir, ++runId.current)
  }

  /**
   * Checks again without starting over: asks which commit the branch is at
   * (free when unchanged) and only re-reads the repo if it moved.
   */
  const checkAgain = useCallback(async () => {
    const s = snap.current
    if (!s || busy.current) return
    busy.current = true
    setRecheck({ kind: 'busy' })
    try {
      const commit = await headCommit(s.owner, s.repo, s.branch)
      if (commit === s.commit) {
        setRecheck({ kind: 'same', commit, at: Date.now() })
        return
      }
      const before = check.state === 'done' ? check.report : null
      const next = await fetchSnapshot({ owner: s.owner, repo: s.repo }, fetch, { owner: s.owner, repo: s.repo, branch: s.branch, private: s.private, hasPages: s.hasPages })
      snap.current = next
      const report = await run(next, appDir.current, ++runId.current, true)
      setRecheck({ kind: 'changed', commit: next.commit ?? commit, ...(before ? diffFindings(before, report) : { fixed: [], added: [] }), at: Date.now() })
    } catch (e) {
      setRecheck({ kind: 'error', message: errorText(e) })
    } finally {
      busy.current = false
    }
  }, [check])

  // "Check repo" on the same repo again: the URL doesn't change, so ask directly
  useEffect(() => {
    const on = () => checkAgain()
    window.addEventListener('shipyard:recheck', on)
    return () => window.removeEventListener('shipyard:recheck', on)
  }, [checkAgain])

  return { check, pickApp, recheck, checkAgain }
}

/**
 * With GitHub connected, keeps asking every 30 s whether the branch moved and
 * checks again when it does. Unchanged answers don't count against GitHub's
 * limit; without a token it doesn't run at all. Pauses in hidden tabs and
 * stops after 30 minutes with no new commits.
 */
function useWatch(active: boolean, report: Report | null, checkAgain: () => Promise<void>) {
  const session = useSession()
  const [state, setState] = useState<'off' | 'watching' | 'paused'>('off')
  const lastChange = useRef(Date.now())
  const commit = report?.repo.commit
  useEffect(() => {
    lastChange.current = Date.now()
  }, [commit])
  useEffect(() => {
    if (!active || !session || !report?.repo.commit) {
      setState('off')
      return
    }
    setState('watching')
    const { owner, repo, branch } = report.repo
    const timer = setInterval(async () => {
      if (document.hidden) return
      if (Date.now() - lastChange.current > WATCH_FOR) {
        setState('paused')
        clearInterval(timer)
        return
      }
      try {
        const head = await headCommit(owner, repo, branch)
        if (head !== report.repo.commit) await checkAgain()
      } catch {
        /* a missed beat is fine — try again next time */
      }
    }, WATCH_EVERY)
    return () => clearInterval(timer)
  }, [active, session, report, checkAgain])
  const resume = () => {
    lastChange.current = Date.now()
    setState('off')
    checkAgain()
  }
  return { state, resume, connected: Boolean(session) }
}

/** While a page's code loads, if that takes more than a blink: the shape of a page, not a word. A screen tall (under the header), so the footer waits below and isn't pushed out when the page arrives. */
export function PageLoading() {
  return (
    <section className="px-5 pb-20 pt-10 md:px-8 md:pb-24 md:pt-14" aria-busy="true" aria-label="Loading the page">
      <div className="mx-auto min-h-[calc(100svh-4rem)] max-w-shell animate-pulse">
        <div className="h-3 w-24 rounded bg-line/70" />
        <div className="mt-5 h-9 w-2/3 max-w-xl rounded bg-line/70" />
        <div className="mt-4 h-4 w-full max-w-2xl rounded bg-line/50" />
        <div className="mt-2 h-4 w-5/6 max-w-xl rounded bg-line/50" />
        <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-36 rounded border border-line bg-bg2" />
          ))}
        </div>
      </div>
    </section>
  )
}

/** A path that isn't a page. */
export function NotFound() {
  return (
    <section className="px-5 pb-20 pt-10 md:px-8 md:pb-24 md:pt-14">
      <div className="mx-auto min-h-[40vh] max-w-shell">
        <span className="eyebrow">404</span>
        <h1 className="page-title">There’s no page here.</h1>
        <p className="page-lead">The link may be old or mistyped.</p>
        <div className="mt-8 flex flex-wrap gap-3">
          <a href={href.home} className="btn-primary t-button-lg px-5 py-3">Check a repo</a>
          <a href={href.showcase} className="btn-secondary t-button-lg px-5 py-3">Showcase</a>
        </div>
      </div>
    </section>
  )
}

/** A thin bar along the top while the next page is on its way (only if it takes a moment). */
function Progress() {
  const busy = useRouterState({ select: (s) => s.status === 'pending' })
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (!busy) return void setShown(false)
    const t = setTimeout(() => setShown(true), 120)
    return () => clearTimeout(t)
  }, [busy])
  return (
    <div aria-hidden="true" className={`pointer-events-none fixed inset-x-0 top-0 z-[100] h-[2px] overflow-hidden transition-opacity duration-200 ${shown ? 'opacity-100' : 'opacity-0'}`}>
      <div className="h-full w-1/3 animate-[route-progress_1.1s_ease-in-out_infinite] bg-accent" />
    </div>
  )
}

/** "/proof/how#gaps": scroll to that section once the page has rendered (it may still be loading). */
function useSectionScroll() {
  const at = useRouterState({ select: (s) => `${s.location.pathname}#${s.location.hash}` })
  const was = useRef(window.location.pathname)
  useEffect(() => {
    const [path, id] = at.split('#')
    const samePage = path === was.current
    was.current = path
    if (!id) return
    return scrollToSection(decodeURIComponent(id), samePage)
  }, [at])
}

function errorText(e: unknown): string {
  return e instanceof GitHubError && e.rateLimitReset
    ? `${e.message} It resets at ${e.rateLimitReset.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`
    : (e as Error).message || 'Something went wrong reading the repo.'
}

function Home({ repo }: { repo?: string }) {
  const { check, pickApp, recheck, checkAgain } = useChecker(repo)
  const report = check.state === 'done' ? check.report : null
  const watch = useWatch(Boolean(report), report, checkAgain)

  // bring the results into view once they're in
  useEffect(() => {
    if (check.state === 'done') setTimeout(() => scrollToSection('results', true), 120)
  }, [check.state])

  return (
    <>
      <div className={FRAME} data-motion>
        <Hero initial={repo} busy={check.state === 'running'} />
        {check.state === 'running' && (
          <div className="border-t border-line px-6 py-10 text-center md:px-14" aria-live="polite">
            <p className="font-mono text-sm text-muted">
              {check.label}
              {check.total ? ` — ${check.done} of ${check.total} files` : '…'}
            </p>
            <div className="mx-auto mt-4 h-[3px] max-w-md overflow-hidden bg-line">
              <div
                className="h-full bg-accent transition-[width] duration-200"
                style={{ width: check.total ? `${(check.done / check.total) * 100}%` : '12%' }}
              />
            </div>
          </div>
        )}
        {check.state === 'error' && (
          <div className="border-t border-line px-6 py-10 md:px-14" role="alert">
            <p className="rounded-lg mx-auto max-w-xl border border-dangerLine bg-dangerSoft px-5 py-4 text-center text-danger">
              {check.message}{' '}
              <ReportLink preset={{ error: check.message, details: repo ? [`Repo: ${repo}`] : [] }} className="text-danger" />
            </p>
            {check.connect && (
              <div className="mx-auto mt-5 max-w-xl">
                <ConnectGitHub owner={repo ? parseRepoInput(repo)?.owner : undefined} title="Private repo? Connect GitHub to check it" compact />
              </div>
            )}
          </div>
        )}
        {check.state === 'done' && (
          <ChunkBoundary>
          <Suspense fallback={<div className="border-t border-line px-5 py-10 md:px-8"><PanelSkeleton label="Loading the results" className="mx-auto max-w-shell" /></div>}>
            <Results
              key={`${check.report.repo.owner}/${check.report.repo.repo}/${check.report.detection.workingDir}`}
              report={check.report}
              onPickApp={pickApp}
              toolbar={<RecheckBar commit={check.report.repo.commit} branch={check.report.repo.branch} recheck={recheck} onCheckAgain={checkAgain} watch={watch} />}
            />
          </Suspense>
          </ChunkBoundary>
        )}
      </div>

      {check.state === 'idle' && (
        <div className={FRAME} data-motion>
          <Statement />
          <Features />
          <Guide />
          <Gallery />
          <Faq />
        </div>
      )}
    </>
  )
}

/** The frame around every page: banner, navigation, the page, the closing panel. */
export function Shell({ children }: { children?: ReactNode }) {
  // the page on screen (not the one being loaded), so leaving home never shows an empty frame
  const route = useShownRoute()
  useSectionScroll()

  return (
    <>
      <Progress />
      <ChannelBanner />
      <Nav />
      <ActivityDrawer />
      <ReportDialog />
      {/* on a site's page it would sit on the chat; the page has its own link */}
      {route.page !== 'site' && <ReportButton />}
      <main id="main">
        {route.page === 'home' && !children ? (
          <Home repo={route.repo} />
        ) : (
          <div className={STACK} data-motion>
            <ChunkBoundary resetKey={route.page}>
              <Suspense fallback={<PageLoading />}>{children ?? <Outlet />}</Suspense>
            </ChunkBoundary>
          </div>
        )}
      </main>
      {/* after <main>, so it's the page's footer (contentinfo) and not part of
          its content; its words rise in like the page's (data-motion), and the
          page-change curtain moves it with the page (lib/curtain) */}
      <div id="footer" data-motion>
        <ConversionPanel />
      </div>
    </>
  )
}
