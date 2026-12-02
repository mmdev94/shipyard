import { ago } from '../../lib/watch/data'
import { HourBars } from '../watch/charts'
import { pct, secs, type SiteStatus } from '../../lib/siteStatus.ts'

const LOOK = {
  up: { dot: 'bg-good', text: 'text-goodText', word: 'Up' },
  down: { dot: 'bg-bad', text: 'text-badText', word: 'Down' },
  unknown: { dot: 'bg-muted', text: 'text-muted', word: 'No recent check' },
  unchecked: { dot: 'bg-line', text: 'text-muted', word: 'Not checked yet' },
}

/** One line on a card. */
export function HealthLine({ st }: { st: SiteStatus }) {
  const l = LOOK[st.health]
  const s = st.s
  return (
    <p className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[13px]">
      <span className={`inline-flex items-center gap-1.5 font-semibold ${l.text}`}>
        <span aria-hidden className={`h-2 w-2 rounded-full ${l.dot}`} />
        {l.word}
      </span>
      {s && <span className="text-muted" title="Share of checks that got an answer, last 7 days">{pct(s.up7)} this week</span>}
      {s?.ttfb50 != null && <span className="text-muted" title="Typical time to the first byte, last 24 h">{secs(s.ttfb50)}</span>}
      {st.health === 'unchecked' && <span className="text-muted">checked every 5 min</span>}
    </p>
  )
}

/** The site page's status panel: now, the week, speed, and what went wrong lately. */
export function HealthPanel({ st, hours, site, generated }: { st: SiteStatus; hours: string[]; site: string; generated?: string }) {
  const l = LOOK[st.health]
  const s = st.s
  if (!s)
    return (
      <div className="rounded-xl border border-line bg-surface p-4 text-[14.5px] text-muted sm:p-5">
        <p className="font-semibold text-ink">Status: not checked yet</p>
        <p className="mt-1">Shipyard’s probe checks every listed site every 5 minutes from GitHub’s servers. A site someone added is checked from the next run on.</p>
      </div>
    )
  const recent = s.incidents.slice(-3).reverse()
  return (
    <div className="rounded-xl border border-line bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <p className={`flex items-center gap-2 text-[17px] font-semibold ${l.text}`}>
          <span aria-hidden className={`h-2.5 w-2.5 rounded-full ${l.dot}`} />
          {l.word}
          {s.last && <span className="text-[13.5px] font-normal text-muted">{st.health === 'down' && s.last.status ? `answered ${s.last.status} · ` : ''}checked {ago(s.last.at, generated ? Date.parse(generated) : undefined)}</span>}
        </p>
        <a href={`/proof/site/${site}`} className="text-[14px] font-semibold text-accent hover:underline">Every check →</a>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2 text-[14px] sm:grid-cols-4">
        {[
          ['Up, 24 h', pct(s.up24)],
          ['Up, 7 days', pct(s.up7)],
          ['Answer, typical', secs(s.ttfb50)],
          ['Answer, slow 10%', secs(s.ttfb90)],
        ].map(([k, v]) => (
          <div key={k}>
            <dt className="text-muted">{k}</dt>
            <dd className="font-display tabular-nums text-[1.35rem] font-semibold leading-tight text-ink">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-4">
        <p className="mb-1.5 text-[12.5px] text-muted">Last 48 hours, one bar an hour</p>
        <HourBars hours={hours} h={s.h} count={48} height={24} compact />
      </div>
      {recent.length > 0 && (
        <ul className="mt-3 space-y-1 text-[13.5px] text-muted">
          {recent.map((i) => (
            <li key={i.start}>
              <span className="font-semibold text-badText">Down</span> {new Date(i.start).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
              {i.end ? ` for ${Math.max(5, Math.round((Date.parse(i.end) - Date.parse(i.start)) / 60_000))} min` : ', still'} · {i.reason}
              {i.network && ' · most of ms.computer was down too'}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
