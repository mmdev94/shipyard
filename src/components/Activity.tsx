import { useEffect } from 'react'
import { describe, isWrite, setActivityOpen, useActivity, useActivityOpen } from '../lib/github/activity.ts'
import { useSession } from '../lib/github/client.ts'

const time = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })

/** "Activity · 12" — opens the log of everything done with the token. */
export function ActivityButton({ className = '' }: { className?: string }) {
  const log = useActivity()
  const writes = log.filter((e) => isWrite(e.method)).length
  return (
    <button type="button" onClick={() => setActivityOpen(true)} className={className}>
      What Shipyard did with your token{log.length ? ` · ${log.length} call${log.length === 1 ? '' : 's'}${writes ? `, ${writes} change${writes === 1 ? '' : 's'}` : ''}` : ''}
    </button>
  )
}

/** Side panel: every GitHub API call made with the token in this tab, in plain words. The list lives in this tab only. */
export function ActivityDrawer() {
  const open = useActivityOpen()
  const log = useActivity()
  const session = useSession()
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setActivityOpen(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])
  if (!open) return null
  const writes = log.filter((e) => isWrite(e.method))

  return (
    <div data-enter="drawer" className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label="Token activity">
      <button type="button" aria-label="Close" onClick={() => setActivityOpen(false)} className="absolute inset-0 bg-black/40" />
      <aside className="relative flex h-full w-full max-w-[520px] flex-col border-l border-line bg-surface shadow-2xl">
        <div className="border-b border-line p-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <span className="eyebrow">Token activity</span>
              <h2 className="t-title mt-3">What Shipyard did with your token</h2>
            </div>
            <button type="button" onClick={() => setActivityOpen(false)} className="t-button rounded-lg border border-line px-3 py-1.5 hover:border-ink/30">
              Close
            </button>
          </div>
          <p className="t-small mt-3 text-muted">
            Every GitHub API call made with it in this tab, newest first — {log.length} in all, {writes.length} that changed
            something. The page’s security policy blocks every host except GitHub, so this is the whole list. The list itself
            is kept in this tab’s memory only: it starts over when you refresh or disconnect, even if your token is kept in
            this browser, and other tabs keep their own.
          </p>
          {!session && <p className="t-small mt-3 text-ink2">Not connected — no token in this tab.</p>}
        </div>
        <ol className="flex-1 divide-y divide-line/70 overflow-y-auto" data-lenis-prevent>
          {log.length === 0 && <li className="t-small p-5 text-muted">Nothing yet.</li>}
          {log.map((e) => {
            const w = isWrite(e.method)
            const ok = e.status >= 200 && e.status < 400
            return (
              <li key={e.id} className={`px-5 py-3 ${w ? 'bg-warnSoft' : ''}`}>
                <div className="flex items-start gap-3">
                  <span
                    className={`t-label mt-0.5 shrink-0 rounded-full px-2 py-0.5 ${
                      w ? 'bg-[#f5a524] text-[#1c1405]' : 'bg-bg2 text-muted'
                    }`}
                  >
                    {w ? 'change' : 'read'}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="t-small text-ink">
                      {describe(e.method, e.path)}
                      {e.count > 1 && <span className="text-muted"> · ×{e.count}</span>}
                    </p>
                    <p className="font-mono t-fine mt-1 break-all text-muted">
                      {time(e.at)} · {e.method} {e.path} ·{' '}
                      <span className={ok || e.status === 404 ? '' : 'text-danger'}>{e.status || 'no answer'}</span>
                    </p>
                  </div>
                </div>
              </li>
            )
          })}
        </ol>
      </aside>
    </div>
  )
}
