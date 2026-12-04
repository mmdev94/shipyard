import { useCallback, useEffect, useMemo, useState } from 'react'
import { listed, STORE, useListed, useStore } from '../lib/deploys.ts'
import { checkStore, type StoreCheck } from '../lib/storeCheck.ts'
import { href } from '../lib/route'
import { CardsSkeleton } from './Skeleton'

const span = (ms: number) => (ms < 90_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : ms < 5_400_000 ? `${Math.round(ms / 60_000)} min` : ms < 172_800_000 ? `${Math.round(ms / 3_600_000)} h` : `${Math.round(ms / 86_400_000)} days`)

/** Shipyard's own data, read from its three replicas and checked in this browser. */
export function StoreLive() {
  const store = useStore()
  const items = useListed(store)
  const deploys = useMemo(() => listed(items), [items])
  const [check, setCheck] = useState<StoreCheck | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = useCallback(async () => {
    setBusy(true)
    setError('')
    try {
      setCheck(await checkStore(STORE.app))
    } catch (e) {
      setError((e as Error).message)
    }
    setBusy(false)
  }, [])
  useEffect(() => {
    if (store) void run()
  }, [store, run])

  if (store === undefined) return <CardsSkeleton label="Asking this site’s replicas" />
  if (store === null)
    return <p className="t-body rounded-xl border border-line bg-bg2 p-5 text-muted">This copy of Shipyard is served without storage, so there’s nothing to check here.</p>
  const facts: [string, string][] = check
    ? [
        [`${check.signed} / ${check.entries}`, `entries carry a valid signature, checked in your browser just now${check.bad ? `; ${check.bad} don’t, and every page ignores them` : ''}`],
        [check.replicas.length < 3 ? `${check.replicas.length} of 3` : check.agree ? 'Identical' : 'Catching up', check.replicas.length < 3 ? 'replicas answered; a new version starts with one and adds the rest' : check.agree ? 'all three replicas hold exactly the same data, though they share nothing' : 'the replicas differ for the moment; visitors’ browsers are evening them out'],
        [String(check.older), check.older === 1 ? 'entry was signed before any replica running now had started, so it came from an earlier version or an earlier replica' : 'entries were signed before any replica running now had started, so they came from an earlier version or an earlier replica'],
        [check.oldest ? span(Date.now() - check.oldest) : '—', check.oldest ? `since the oldest entry here was signed, ${new Date(check.oldest).toLocaleString()}` : 'nothing stored yet'],
      ]
    : []
  return (
    <div className="rounded-xl border border-line bg-bg2 p-4 sm:p-6">
      <ul className="grid gap-3 sm:grid-cols-3">
        {(check?.replicas ?? []).map((r) => (
          <li key={r.id} className="rounded-xl border border-line bg-surface p-4">
            <span className="t-title flex items-center gap-2 text-ink">
              <span aria-hidden className="h-2 w-2 rounded-full bg-success" /> Replica <code className="t-code">{r.id.slice(0, 6)}</code>
            </span>
            <span className="t-small mt-1 block text-muted">
              Running for {span(r.upMs)}, holding {r.entries} {r.entries === 1 ? 'entry' : 'entries'}
              {r.fromSnapshot > 0 && `. The deploy that started it gave it ${r.fromSnapshot}`}.
            </span>
          </li>
        ))}
      </ul>
      {facts.length > 0 && (
        <dl className="rounded-lg mt-4 grid gap-px border border-line bg-line sm:grid-cols-2 lg:grid-cols-4">
          {facts.map(([v, l]) => (
            <div key={l} className="flex flex-col bg-surface p-4">
              <dt className="t-small order-2 mt-2 text-muted">{l}</dt>
              <dd className="t-stat">{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {error && <p className="t-small mt-4 text-danger">The check stopped: {error}. Try again.</p>}
      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-3">
        <button type="button" onClick={run} disabled={busy} className="t-button rounded-lg border border-accent bg-accent px-4 py-2.5 text-white hover:bg-accentHover disabled:opacity-60">
          {busy ? 'Checking every replica…' : 'Check again'}
        </button>
        <a href={href.showcase} className="t-button text-accent underline underline-offset-2">
          {deploys.length === 0 ? 'the list in the showcase' : `the ${deploys.length === 1 ? 'listed deploy' : `${deploys.length} listed deploys`}`}
        </a>
        <a href="/_store/export" target="_blank" rel="noopener" className="t-button text-accent underline underline-offset-2">
          the raw data ↗
        </a>
      </div>
      {check && <p className="t-fine mt-3 text-muted">Read and checked in {(check.ms / 1000).toFixed(1)} s. Each deploy counts once, whichever browser listed it, and is checked against GitHub where it’s shown.</p>}
    </div>
  )
}
