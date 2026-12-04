import { useState } from 'react'
import { GetAlerts } from '../components/watch/alerts'
import { HourBars, LineChart, Phases } from '../components/watch/charts'
import { BrowserTest, CodeLine } from '../components/watch/proof'
import { Receipt, ServedBy, Stat, StatusPill, statusOf } from '../components/watch/ui'
import { DATA, DATA_TREE, duration, pct, secs, useSummary, when } from '../lib/watch/data'
import { reasonOf, slug as slugOf } from '../lib/watch/model'
import { href } from '../lib/watch/route'
import { Loading } from './WatchNetwork'

const SITE_URL = typeof window === 'undefined' ? '' : `${window.location.origin}/`

// a bad week can hold dozens of outages: the newest few, and the rest on request
const DOWN_SHOWN = 6

export function SitePage({ slug }: { slug: string }) {
  const { data, error } = useSummary()
  const [allDown, setAllDown] = useState(false)
  if (!data) return <Loading error={error} />
  const { summary } = data
  const s = summary.sites.find((x) => slugOf(x.url) === slug)
  if (!s)
    return (
      <section className="mx-auto max-w-shell px-5 py-24 md:px-8">
        <a href={href.home} className="t-small text-muted hover:text-accent">← All sites</a>
        <h1 className="mt-6 t-h1">Shipyard isn’t measuring {slug}.ms.computer</h1>
        <p className="mt-3 t-lead text-muted">
          <a href={href.how('add')} className="text-accent underline underline-offset-2">Here’s how to add it</a> — it takes a minute.
        </p>
      </section>
    )

  const status = statusOf(s, summary.generated)
  const last = s.last
  const badge = `${DATA}/badges/${slug}.svg`
  const badgeMd = `[![Uptime on ms.computer](${badge})](${SITE_URL}#/site/${slug})`

  return (
    <>
      <section className="border-b border-line bg-surface">
        <div className="mx-auto max-w-shell px-5 pb-10 pt-10 md:px-8">
          <a href={href.home} className="t-small text-muted hover:text-accent">← All sites</a>
          <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2">
            <h1 className="page-title">{s.name}</h1>
            <StatusPill status={status} />
          </div>
          <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 t-small">
            <a href={s.url} target="_blank" rel="noopener" className="font-mono text-accent underline underline-offset-2">{new URL(s.url).hostname} ↗</a>
            {s.repo && (
              <a href={`https://github.com/${s.repo}`} target="_blank" rel="noopener" className="font-mono text-muted hover:text-accent">github.com/{s.repo} ↗</a>
            )}
          </p>
          {last && (
            <p className="mt-4 t-small text-ink2">
              Last checked {when(last.at)}: {last.up ? <>answered <strong>{last.status}</strong> in {secs(last.ttfb)}</> : <strong className="text-badText">{reasonOf(last)}</strong>}
              {last.tries === 2 && last.up && <> (on the second try — the first got {last.firstError})</>}. <Receipt run={summary.run} />
            </p>
          )}
          {/* two tiles a row while each fits a value up to “99 / 99” or “999 ms” on one line (9.5rem; “123 / 123” would need 11.2rem), else one */}
          <div className="mt-8 grid grid-cols-[repeat(auto-fit,minmax(max(9.5rem,34%),1fr))] gap-3 lg:grid-cols-4">
            <Stat label="Uptime, 24 h" value={pct(s.up24)} note={`${s.checks24} checks`} tone={s.up24 != null && s.up24 < 0.95 ? 'bad' : undefined} />
            <Stat label="Uptime, 7 days" value={pct(s.up7)} />
            <Stat label="Median response" value={secs(s.ttfb50)} note={s.ttfb90 != null ? `slowest 10%: over ${secs(s.ttfb90)}` : 'no good answers in 24 h'} />
            <Stat
              label="Served by miners"
              value={pct(s.replica24)}
              note={last?.up ? <>last answer: <ServedBy upstream={last.upstream} up /></> : s.replica24 != null ? 'of good answers, 24 h' : 'no good answers in 24 h'}
            />
          </div>
        </div>
      </section>

      {/* one block under the header: the sections are spaced apart, with no lines between them */}
      <div className="mx-auto max-w-shell space-y-14 px-5 py-12 md:space-y-20 md:px-8 md:py-16">
        <section>
          <h2 className="t-h2">7 days, hour by hour</h2>
          <div data-reveal className="rounded-xl mt-4 border border-line bg-surface p-4 md:p-6">
            <HourBars hours={summary.hours} h={s.h} height={40} />
          </div>
        </section>

        <section>
          <h2 className="t-h2">Response time</h2>
          <p className="mt-1 t-lead text-muted">Median time to first byte of each hour’s good answers, from GitHub’s servers.</p>
          <div data-reveal className="rounded-xl mt-4 border border-line bg-surface p-4 md:p-6">
            <LineChart hours={summary.hours} values={s.h.map((h) => h?.[2] ?? null)} label={`${s.name}: median time to first byte per hour, last 7 days`} />
          </div>
          {last?.up && last.ttfb != null && (
            <div data-reveal className="rounded-xl mt-4 border border-line bg-surface p-4 md:p-6">
              <p className="t-title text-ink">Where the time went in the last check ({secs(last.ttfb)})</p>
              <p className="mb-3 t-fine text-muted">The first three depend on the distance between GitHub and Cloudflare{last.colo ? ` (${last.colo})` : ''}; the last is ms.computer and its miners at work.</p>
              <Phases dns={last.dns} connect={last.connect} tls={last.tls} ttfb={last.ttfb} />
            </div>
          )}
        </section>

        <section>
          <h2 className="t-h2">Downtime, last 7 days</h2>
          {s.incidents.length === 0 ? (
            <p className="mt-3 text-muted">None. Every check got a good answer.</p>
          ) : (
            <ul className="mt-4 divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
              {(allDown ? s.incidents : s.incidents.slice(0, DOWN_SHOWN)).map((i) => (
                <li key={i.start} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-5 py-3.5">
                  <span className="t-body">
                    {i.reason}
                    {i.network && <span className="ml-2 inline-block rounded-full bg-dangerSoft px-2 py-0.5 t-label text-badText">during an ms.computer outage</span>}
                  </span>
                  <span className="tabular t-fine text-muted">
                    {when(i.start)} → {i.end ? when(i.end) : <strong className="text-badText">still down</strong>} · {duration(i.start, i.end)} · {i.checks} failed {i.checks === 1 ? 'check' : 'checks'}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {s.incidents.length > DOWN_SHOWN && (
            <button type="button" onClick={() => setAllDown((v) => !v)} aria-expanded={allDown} className="btn-secondary mt-3 px-4 py-2">
              {allDown ? 'Show the newest only' : `Show all ${s.incidents.length}`}
            </button>
          )}
        </section>

        <section>
          <h2 className="t-h2">Deploys and miners</h2>
          <p className="mt-1 max-w-[70ch] t-lead text-muted">
            Right after a deploy, ms.computer’s own copy answers (“origin”); then miners take over (“replica”). Each switch measured in 7 days:
          </p>
          {s.takeovers.length === 0 ? (
            <p className="mt-3 text-muted">None seen — either no deploy, or miners took over within one check (under 5 minutes).</p>
          ) : (
            <ul className="mt-4 divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
              {s.takeovers.map((t) => (
                <li key={t.start} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-5 py-3.5">
                  <span className="t-body">
                    {t.end ? (
                      <>
                        Miners took over after <strong>{t.minutes} min</strong>
                      </>
                    ) : (
                      <strong className="text-ink">Still on ms.computer’s origin — waiting for miners</strong>
                    )}
                  </span>
                  <span className="tabular t-fine text-muted">
                    first origin answer {when(t.start)}
                    {t.end ? ` → first miner answer ${when(t.end)}` : ` · ${duration(t.start, null)} so far`}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section>
          <GetAlerts slug={slug} name={s.name} />
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <BrowserTest urls={[{ url: s.url, name: s.name }]} title="Test it from your browser" />
            <div className="rounded-xl border border-line bg-surface p-5">
              <h3 className="t-title">Uptime badge for your README</h3>
              <p className="mt-1 t-small text-muted">Updated with every check. It links back here.</p>
              <img src={badge} alt={`${s.name} uptime badge`} className="mt-3 h-5" />
              <div className="mt-3">
                <CodeLine text={badgeMd} />
              </div>
              <p className="mt-4 t-fine text-muted">
                Raw data for this site is in every file on the{' '}
                <a href={DATA_TREE} target="_blank" rel="noopener" className="text-accent underline underline-offset-2">data branch ↗</a>.
              </p>
            </div>
          </div>
        </section>
      </div>
    </>
  )
}
