import { useState } from 'react'
import { useSession } from '../lib/github/client.ts'
import { initialSteps, oneClickDeploy, type Step } from '../lib/github/deploy.ts'
import { ReportLink } from './Report'
import { href, navigateTo } from '../lib/route'

const ICON: Record<Step['state'], string> = { todo: '', doing: '', done: '✓', skip: '–', error: '✕', wait: '!' }
// what the icon means, for screen readers (the icon itself is hidden from them)
const SAY: Record<Step['state'], string> = { todo: 'not started', doing: 'in progress', done: 'done', skip: 'skipped', error: 'failed', wait: 'waiting' }

export function StepList({ steps }: { steps: Step<string>[] }) {
  return (
    <ol className="divide-y divide-line/70 border border-line bg-surface">
      {steps.map((s) => (
        <li key={s.id} className="flex gap-3 px-4 py-3">
          <span
            aria-hidden
            className={`t-label mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full text-bg ${
              s.state === 'done' ? 'bg-ok' : s.state === 'error' ? 'bg-danger' : s.state === 'wait' ? 'bg-warn' : s.state === 'skip' ? 'border border-line text-muted' : s.state === 'doing' ? 'bg-accent' : 'border border-line'
            }`}
          >
            {s.state === 'doing' ? <span className="h-2 w-2 animate-ping rounded-full bg-surface" /> : ICON[s.state]}
          </span>
          {/* a long owner/repo or branch name breaks rather than runs out of its row */}
          <span className="min-w-0 [overflow-wrap:anywhere]">
            <span className={`t-small block ${s.state === 'todo' ? 'text-muted' : 'text-ink'}`}>
              {s.label}
              <span className="sr-only"> ({SAY[s.state]})</span>
            </span>
            {s.note && <span className={`t-fine mt-0.5 block ${s.state === 'error' ? 'text-danger' : s.state === 'wait' ? 'text-warnText' : 'text-muted'}`}>{s.note}</span>}
          </span>
        </li>
      ))}
    </ol>
  )
}

export function OneClick({ owner, repo, branch, yaml, disabled }: { owner: string; repo: string; branch: string; yaml: string; disabled?: boolean }) {
  const session = useSession()
  const [steps, setSteps] = useState<Step[] | null>(null)
  const [state, setState] = useState<'idle' | 'running' | 'ok' | 'error'>('idle')
  if (!session) return null

  const go = async () => {
    setState('running')
    setSteps(initialSteps())
    const res = await oneClickDeploy({ owner, repo, branch, yaml, token: session.token }, setSteps)
    setState(res.ok ? 'ok' : 'error')
    if (res.ok) setTimeout(() => navigateTo(href.track(owner, repo)), 1200)
  }

  return (
    <div className="mt-5 space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={go}
          disabled={disabled || state === 'running'}
          className="t-button-lg rounded-lg border border-accent bg-accent px-6 py-3.5 text-white transition-colors hover:bg-accentHover disabled:opacity-60"
        >
          {state === 'running' ? 'Deploying…' : state === 'error' ? 'Try again' : `Deploy ${repo} →`}
        </button>
        <span className="t-small text-muted">
          Commits one file to <span className="t-code text-ink2">{branch}</span>. Every later push redeploys by itself.
        </span>
      </div>
      {steps && <StepList steps={steps} />}
      {state === 'ok' && <p className="t-small text-success">Started — opening the tracker…</p>}
      {state === 'error' && steps && (
        <p className="t-fine text-muted">
          Stuck even after following that? <ReportLink preset={{ error: steps.find((s) => s.state === 'error')?.note, details: [`Repo: ${owner}/${repo}`, `Failed step: ${steps.find((s) => s.state === 'error')?.label ?? '?'}`] }} />
        </p>
      )}
    </div>
  )
}
