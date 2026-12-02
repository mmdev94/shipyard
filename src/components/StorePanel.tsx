import { useEffect, useMemo, useState } from 'react'
import type { Report } from '../lib/checker/index.ts'
import { ensureSetupSecret, repoCaller } from '../lib/github/deploy.ts'
import { parseCollections, storeFix, storeKind } from '../lib/store.ts'
import { loadStoreFiles } from '../lib/templateFiles.ts'
import { href } from '../lib/route'
import { FixIt } from './FixIt'

/** "Add storage": a pull request that gives the app data that outlives a redeploy. */
export function StorePanel({ report }: { report: Report }) {
  const kind = storeKind(report)
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('notes')
  const [mode, setMode] = useState<'own' | 'shared'>('own')
  const [lib, setLib] = useState<Record<string, string> | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (open && !lib) loadStoreFiles().then(setLib, () => setFailed(true))
  }, [open, lib])
  const names = parseCollections(text)
  const fix = useMemo(() => (lib && names ? storeFix(report, lib, names, mode) : null), [lib, text, mode, report]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!kind || report.detection.store) return null
  const { owner, repo } = report.repo
  return (
    <div className="rounded-lg border border-line bg-surface">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left hover:bg-bg2">
        <span>
          <span className="font-mono block text-[11px] uppercase tracking-[0.14em] text-accent">Storage</span>
          <span className="mt-1 block font-semibold text-ink">Does this app need to remember things? Add storage</span>
          <span className="mt-0.5 block text-[14px] text-muted">Comments, votes, scores, a guestbook — kept on ms.computer, which has no database, through restarts and redeploys.</span>
        </span>
        <span aria-hidden className="text-[20px] text-muted">{open ? '−' : '+'}</span>
      </button>
      {open && (
        <div className="space-y-4 border-t border-line px-5 py-4">
          <label className="block text-[14px]">
            <span className="font-semibold text-ink">What will it keep?</span>
            <input value={text} onChange={(e) => setText(e.target.value)} aria-invalid={!names} aria-describedby="store-names-hint" className="rounded-lg font-mono mt-1.5 block w-full max-w-[420px] border border-line px-3 py-2 text-[14px]" />
            <span id="store-names-hint" className={`mt-1 block text-[13px] ${names ? 'text-muted' : 'text-danger'}`}>{names ? 'Collections, like notes or votes. You can change them later in store.config.json.' : 'Up to 8 different lowercase words, separated by commas.'}</span>
          </label>
          <fieldset className="text-[14px]">
            <legend className="font-semibold text-ink">Who can change an entry?</legend>
            {(
              [
                ['own', 'Only whoever wrote it', 'comments, votes, scores'],
                ['shared', 'Anyone', 'a shared board or a counter of the page’s own'],
              ] as const
            ).map(([id, label, eg]) => (
              <label key={id} className="mt-1.5 flex items-baseline gap-2">
                <input type="radio" name="store-mode" checked={mode === id} onChange={() => setMode(id)} />
                <span>
                  {label} <span className="text-muted">— {eg}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <p className="text-[13.5px] leading-relaxed text-muted">
            <strong className="text-ink">Everything stored is public</strong>, so no passwords or private data. Up to 16 KB an entry, 1 MB a person and 32 MB in all.{' '}
            {kind === 'node' && <>Your server adds two lines; they’re in the pull request. </>}
            <a href={href.store} className="font-semibold text-accent underline underline-offset-2">How it works, and its limits</a>
          </p>
          {failed && <p className="text-[14px] text-danger">The library didn’t load. Reload the page and try again.</p>}
          {fix && (
            <FixIt
              key={`${text} ${mode}`}
              fix={fix}
              report={report}
              showHeader={false}
              label="Preview the change →"
              beforePr={async (token) => {
                await ensureSetupSecret(repoCaller(owner, repo, token), token)
              }}
              done={
                <>
                  Merging it deploys the app with storage —{' '}
                  <a href={href.track(owner, repo)} className="font-semibold text-accent underline underline-offset-4">
                    follow it in the tracker
                  </a>
                  .
                </>
              }
            />
          )}
        </div>
      )}
    </div>
  )
}
