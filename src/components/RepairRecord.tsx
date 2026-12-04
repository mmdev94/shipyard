import { useState } from 'react'
import { explain, useSession } from '../lib/github/client.ts'
import { repairRecord } from '../lib/github/sites.ts'
import { href } from '../lib/route'

/**
 * The site went live but GitHub's API failed while recording which deployment
 * it is. Without that, the next update can't replace it. One redeploy that
 * replaces exactly that deployment fixes it, and records it.
 */
export function RepairRecord({ owner, repo, depId: known, logUrl, onStarted }: { owner: string; repo: string; depId: string | null; logUrl: string; onStarted: () => void }) {
  const session = useSession()
  const [dep, setDep] = useState(known ?? '')
  const [state, setState] = useState<{ kind: 'idle' | 'busy' | 'done' } | { kind: 'error'; text: string }>({ kind: 'idle' })
  const go = async () => {
    if (!session) return
    setState({ kind: 'busy' })
    try {
      await repairRecord(owner, repo, dep.trim(), session.token)
      setState({ kind: 'done' })
      onStarted()
    } catch (e) {
      setState({ kind: 'error', text: explain(e, 'start a run (it needs the Actions permission)') })
    }
  }
  return (
    <div className="rounded-xl border border-warn/40 bg-warnSoft p-5">
      <p className="t-title text-warnText">The site is live, but this deploy wasn’t recorded</p>
      <p className="t-small mt-1.5 text-ink2">
        GitHub’s API failed for a moment while saving which deployment went live. The next update needs it to replace the
        old version. One repair run fixes that: it redeploys, replacing exactly this deployment, and records it.
      </p>
      {!known && (
        <p className="t-small mt-2 text-muted">
          Find the id in the run’s{' '}
          <a href={logUrl} target="_blank" rel="noopener" className="text-accent underline underline-offset-2">
            Deploy step log ↗
          </a>{' '}
          — the last line that reads “Deployment: dep_…”.
        </p>
      )}
      {state.kind === 'done' ? (
        <p className="t-small mt-3 text-success">Repair run started — follow it above.</p>
      ) : session ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <input
            value={dep}
            onChange={(e) => setDep(e.target.value)}
            placeholder="dep_…"
            spellCheck={false}
            aria-label="Deployment id"
            className="t-small rounded-lg font-mono min-w-0 flex-1 border border-line bg-surface px-3 py-2 outline-none focus:border-accent"
          />
          <button type="button" onClick={go} disabled={state.kind === 'busy' || !dep.trim()} className="t-button rounded-lg border border-accent bg-accent px-4 py-2 text-white hover:bg-accentHover disabled:opacity-60">
            {state.kind === 'busy' ? 'Starting…' : 'Repair'}
          </button>
        </div>
      ) : (
        <p className="t-small mt-3 text-muted">
          <a href={href.sites} className="text-accent underline underline-offset-4">Connect GitHub</a> to repair it in
          one click — or run the workflow from the Actions tab with <code className="t-code">replace_deployment</code> set to that id.
        </p>
      )}
      {state.kind === 'error' && <p className="t-small mt-2 text-danger">{state.text}</p>}
    </div>
  )
}
