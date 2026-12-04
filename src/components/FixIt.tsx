import { useEffect, useState, type ReactNode } from 'react'
import type { Report } from '../lib/checker/types.ts'
import { diffLines, type FileChange, type Fix, type Read } from '../lib/fixes.ts'
import { explain, useSession } from '../lib/github/client.ts'
import { openFixPr } from '../lib/github/fixpr.ts'
import { readRepoFile } from '../lib/checker/github.ts'
import { ReportLink } from './Report'
import { ConnectGitHub } from './Connect'

/** Reads a file at the checked commit for the preview (the PR itself re-reads at the newest commit). */
const rawRead = (r: Report) => (path: string) => readRepoFile(r.repo, path)

function Diff({ c }: { c: FileChange }) {
  const lines = diffLines(c.before, c.after)
  const label = c.after === null ? 'deleted' : c.before === null ? 'new file' : 'changed'
  return (
    <div className="rounded-lg border border-line">
      <div className="t-fine flex items-center justify-between gap-2 border-b border-line bg-bg2 px-3 py-1.5 font-mono">
        <span className="truncate text-ink2">{c.path}</span>
        <span className={c.after === null ? 'text-danger' : 'text-muted'}>{label}</span>
      </div>
      {c.after === null ? (
        <p className="t-fine px-3 py-2 text-muted">The whole file is removed{c.before ? ` (${c.before.split('\n').length} lines — not shown here)` : ''}.</p>
      ) : (
        <pre className="t-fine max-h-[260px] overflow-auto font-mono" data-lenis-prevent>
          {lines.map((l, i) => (
            <div key={i} className={l.kind === '+' ? 'bg-successSoft text-success' : l.kind === '-' ? 'bg-dangerSoft text-danger' : 'text-muted'}>
              <span className="inline-block w-5 select-none pl-1.5">{l.kind === ' ' ? '' : l.kind}</span>
              {l.text || ' '}
            </div>
          ))}
        </pre>
      )}
    </div>
  )
}

/** "Fix it for me": preview the exact change, then open it as a pull request. */
export function FixIt({
  fix,
  report,
  showHeader = true,
  label = 'Fix it for me →',
  variant = 'primary',
  read,
  beforePr,
  onOpen,
  onDone,
  onBusy,
  done,
}: {
  fix: Fix
  report: Report
  showHeader?: boolean
  label?: string
  /** how the closed button looks: a secondary way sits under a primary one */
  variant?: 'primary' | 'secondary'
  /** reads files for the preview; default: at the checked commit */
  read?: Read
  /** runs with the token before the PR is opened (e.g. saving the setup secret a move needs) */
  beforePr?: (token: string) => Promise<void>
  onOpen?: () => void
  onDone?: (pr: { url: string; number: number }) => void
  /** true while the pull request is being opened */
  onBusy?: (busy: boolean) => void
  /** what to say once the PR is open */
  done?: ReactNode
}) {
  const session = useSession()
  const [open, setOpen] = useState(false)
  const [preview, setPreview] = useState<FileChange[] | null>(null)
  const [state, setState] = useState<{ kind: 'idle' | 'busy' } | { kind: 'done'; url: string; number: number } | { kind: 'error'; text: string }>({ kind: 'idle' })

  // built when it opens, and again when the fix changes while it's open (other options, a newer check)
  useEffect(() => {
    if (!open) return
    let live = true
    setPreview(null)
    fix.build(read ?? rawRead(report)).then(
      (p) => live && setPreview(p),
      () => live && setPreview([]),
    )
    return () => {
      live = false
    }
  }, [open, fix, report, read])

  const go = async () => {
    if (!session) return
    setState({ kind: 'busy' })
    onBusy?.(true)
    try {
      if (beforePr) await beforePr(session.token)
      const r = await openFixPr({ owner: report.repo.owner, repo: report.repo.repo, branch: report.repo.branch, token: session.token, fix })
      setState({ kind: 'done', url: r.url, number: r.number })
      onDone?.(r)
    } catch (e) {
      setState({ kind: 'error', text: explain(e, 'open a pull request here (it needs Contents and Pull requests: write on this repo)') })
    } finally {
      onBusy?.(false)
    }
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => {
          setOpen(true)
          onOpen?.()
        }}
        className={
          variant === 'primary'
            ? 't-button rounded-lg inline-flex items-center gap-2 border border-accent bg-accent px-3.5 py-2 text-white hover:bg-accentHover'
            : 't-button rounded-lg inline-flex items-center gap-2 border border-line bg-surface px-3.5 py-2 text-ink transition-colors hover:border-ink/30'
        }
      >
        {label}
      </button>
    )
  }
  return (
    <div className="rounded-xl space-y-3 border border-accent/40 bg-surface p-4">
      {showHeader && (
        <div>
          <p className="t-title text-ink">{fix.title}</p>
          <p className="t-small mt-1 text-muted">{fix.summary}</p>
        </div>
      )}
      {fix.warning && <p className="t-small border-l-2 border-danger pl-3 text-danger">{fix.warning}</p>}
      {preview === null && <p className="t-fine text-muted">Preparing the change…</p>}
      {preview && preview.length === 0 && <p className="t-fine text-muted">The preview couldn’t read the files — the pull request reads them itself.</p>}
      {preview && preview.map((c) => <Diff key={c.path} c={c} />)}

      {state.kind === 'done' ? (
        <p className="t-small rounded-lg border border-ok/40 bg-successSoft px-4 py-3">
          Opened{' '}
          <a href={state.url} target="_blank" rel="noopener" className="text-accentText underline underline-offset-4 hover:text-ink">
            pull request #{state.number} ↗
          </a>
          . {done ?? 'Review and merge it on GitHub, then check the repo again.'}
        </p>
      ) : session ? (
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={go} disabled={state.kind === 'busy'} className="t-button rounded-lg border border-accent bg-accent px-4 py-2.5 text-white hover:bg-accentHover disabled:opacity-60">
            {state.kind === 'busy' ? 'Opening…' : 'Open a pull request'}
          </button>
          <span className="t-fine text-muted">On a new branch — nothing changes in {report.repo.branch} until you merge it.</span>
        </div>
      ) : (
        <ConnectGitHub owner={report.repo.owner} title="Connect GitHub to open this as a pull request" compact />
      )}
      {state.kind === 'error' && (
        <p className="t-small text-danger">
          {state.text} <ReportLink preset={{ error: state.text, details: [`Repo: ${report.repo.owner}/${report.repo.repo}`, `Fix: ${fix.id}`] }} className="text-danger" />
        </p>
      )}
    </div>
  )
}
