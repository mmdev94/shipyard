import { useEffect, useState } from 'react'
import { checkStore, STORE_APP, type StoreCheck } from '../lib/storeCheck.ts'
import { href } from '../lib/route'

const span = (ms: number) => (ms < 90_000 ? 'a minute' : ms < 5_400_000 ? `${Math.round(ms / 60_000)} minutes` : ms < 172_800_000 ? `${Math.round(ms / 3_600_000)} hours` : `${Math.round(ms / 86_400_000)} days`)

/**
 * Under the home page's first screen: this site's own data, read from its
 * replicas and checked by the visitor's browser. Nothing here is written by
 * hand; where the site runs without storage it isn't shown.
 */
export function StoreStrip() {
  const [check, setCheck] = useState<StoreCheck | null>(null)
  const [gone, setGone] = useState(false)
  useEffect(() => {
    let here = true
    const t = setTimeout(() => {
      checkStore(STORE_APP).then(
        (c) => here && setCheck(c),
        () => here && setGone(true),
      )
    }, 400) // after the page itself
    return () => {
      here = false
      clearTimeout(t)
    }
  }, [])
  if (gone) return null
  const started = check ? Math.max(0, ...check.replicas.map((r) => r.upMs)) : 0
  const three = check?.replicas.length === 3
  return (
    <section aria-labelledby="live-data" className="border-t border-line px-6 py-8 md:px-14">
      <div className="mx-auto flex max-w-shell flex-col gap-5 lg:flex-row lg:items-center lg:justify-between lg:gap-10">
        <div className="max-w-[62ch] lg:min-h-[76px]">
          <h2 id="live-data" className="text-[17px] font-semibold text-ink">
            {!check ? 'Reading this site’s own data from its replicas…' : check.entries === 0 ? 'This site’s storage is running, and nobody has listed a deploy yet.' : check.older > 0 ? `${three ? 'These three replicas' : 'These replicas'} started ${span(started)} ago. The data in them is older.` : 'This site keeps its own data here, too.'}
          </h2>
          <p className="mt-1.5 text-[15px] leading-relaxed text-muted">
            {!check
              ? 'Your browser asks all three and checks every signature.'
              : check.entries === 0
                ? `Your browser asked ${check.replicas.length === 1 ? 'one replica' : `${check.replicas.length} replicas`} just now, in ${(check.ms / 1000).toFixed(1)} s. The first deploy someone lists in the showcase is kept here.`
                : `${check.signed} of ${check.entries} stored ${check.entries === 1 ? 'entry has' : 'entries have'} a valid signature${check.older > 0 ? `, and ${check.older === 1 ? 'one was' : `${check.older} were`} signed before any of these replicas started` : ''}. Checked by your browser just now, in ${(check.ms / 1000).toFixed(1)} s.`}
            {' '}
            <a href={href.store} className="font-semibold text-accent underline decoration-accent/40 underline-offset-4 hover:decoration-accent">
              {three && check?.agree && check.entries ? 'All three match. See how →' : 'How it works →'}
            </a>
          </p>
        </div>
        <div className="shrink-0 lg:pr-8">
          <ul className="flex gap-2" aria-label="Replicas">
            {[0, 1, 2].map((i) => {
              const r = check?.replicas[i]
              return (
                <li key={i} className={`min-w-[86px] border px-3 py-2 text-center ${r ? 'border-line bg-white' : 'border-dashed border-line'}`}>
                  <span className="font-mono block text-[11px] text-muted">{r ? r.id.slice(0, 6) : check ? 'starting' : '······'}</span>
                  <span className="mt-0.5 flex items-center justify-center gap-1.5 text-[13px] font-semibold text-ink">
                    <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${r ? 'bg-[#13804a]' : 'bg-line'}`} />
                    {r ? `holds ${r.entries}` : '—'}
                  </span>
                </li>
              )
            })}
          </ul>
        </div>
      </div>
    </section>
  )
}
