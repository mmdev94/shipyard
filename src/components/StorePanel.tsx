import { useId, useState } from 'react'
import type { Report } from '../lib/checker/index.ts'
import { storeKind } from '../lib/store.ts'
import type { WorkflowConfig } from '../lib/workflow.ts'
import { AddStorage } from './AddStorage'

/**
 * "Add storage", on a repo's check results: data that outlives a redeploy, in one click or a reviewed pull request.
 * `cfg`: the deploy settings as edited on the page, which the workflow it adds follows.
 */
export function StorePanel({ report, cfg }: { report: Report; cfg?: WorkflowConfig }) {
  // Decided once. After "Add storage and deploy" the next check (the page
  // watches the branch) finds the store; the panel stays, with the code to paste.
  const [offer] = useState(() => Boolean(storeKind(report)) && !report.detection.store)
  const [open, setOpen] = useState(false)
  // kept once opened, so closing the panel mid-way doesn't drop a run in progress
  const [seen, setSeen] = useState(false)
  const id = useId()
  if (!offer) return null
  return (
    <div className="rounded-lg border border-line bg-surface">
      <button
        type="button"
        onClick={() => {
          setOpen((o) => !o)
          setSeen(true)
        }}
        aria-expanded={open}
        aria-controls={id}
        className="flex w-full items-center justify-between gap-4 rounded-lg px-5 py-4 text-left hover:bg-bg2"
      >
        <span>
          <span className="t-label block text-accent">Storage</span>
          <span className="t-title mt-1 block text-ink">Does this app need to remember things? Add storage</span>
          <span className="t-small mt-0.5 block text-muted">Comments, votes, scores, a guestbook — kept on ms.computer, which has no database, through restarts and redeploys.</span>
        </span>
        <span aria-hidden className="text-[20px] text-muted">{open ? '−' : '+'}</span>
      </button>
      {seen && (
        <div id={id} hidden={!open} className="border-t border-line px-5 py-5">
          <AddStorage report={report} settings={cfg} shown={open} />
        </div>
      )}
    </div>
  )
}
