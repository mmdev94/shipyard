import { useEffect, useMemo, useRef, useState } from 'react'
import { checkDeploy, listed, perRepo, remember, remembered, useListed, useStore, type Listed, type Verdict } from '../lib/deploys.ts'
import { href } from '../lib/route'
import { publicGet } from '../lib/track'

/** Checked without being asked: each costs two of GitHub's 60 an hour. */
const AUTO = 6
const SHOWN = 24

type State = Verdict | 'asking' | { limit: string } | undefined
const id = (l: Listed) => `${l.owner}/${l.repo}#${l.id}`

function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000)
  return s < 3600 ? `${Math.max(1, Math.round(s / 60))} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago`
}

/** Deploys people listed, each checked on GitHub by this browser. Hidden where the site runs without storage. */
export function DeployList() {
  const store = useStore()
  const items = useListed(store)
  const all = useMemo(() => listed(items), [items])
  const [state, setState] = useState<Record<string, State>>({})
  const started = useRef(new Set<string>())

  const of = (l: Listed): State => state[id(l)] ?? remembered(l) ?? undefined
  const verdict = (l: Listed) => {
    const v = of(l)
    return v && typeof v === 'object' && 'ok' in v ? v : null
  }
  // What GitHub says isn't a deploy isn't shown as one.
  const shown = perRepo(all, (l) => verdict(l)?.ok === false)
  const confirmed = shown.filter((l) => verdict(l)?.ok).length
  const refused = all.filter((l) => verdict(l)?.ok === false).length

  const ask = async (l: Listed) => {
    setState((s) => ({ ...s, [id(l)]: 'asking' }))
    try {
      const v = await checkDeploy(l, publicGet)
      remember(l, v)
      setState((s) => ({ ...s, [id(l)]: v }))
    } catch (e) {
      setState((s) => ({ ...s, [id(l)]: { limit: (e as Error).message } }))
    }
  }
  // The newest few that GitHub hasn't confirmed to this browser yet, one at a time.
  const asking = Object.values(state).includes('asking')
  const limited = Object.values(state).some((v) => typeof v === 'object' && 'limit' in v)
  const next = shown.slice(0, SHOWN).find((l) => !of(l))
  useEffect(() => {
    if (!store || asking || limited || !next || started.current.has(id(next)) || started.current.size >= AUTO) return
    started.current.add(id(next))
    void ask(next)
  })

  if (!store) return null

  return (
    <section aria-labelledby="listed-deploys" className="rounded-lg border border-line bg-surface">
      <div className="border-b border-line px-5 py-4">
        <h2 id="listed-deploys" className="font-display text-[1.4rem] font-semibold tracking-[-0.02em]">
          Shipped to ms.computer
        </h2>
        <p className="mt-1 text-[14.5px] text-muted">
          {shown.length === 0
            ? 'No deploys listed yet. Open a deploy in the tracker and press “Add this deploy”.'
            : `The latest deploy of each repo people listed. GitHub has confirmed ${confirmed} of ${shown.length} to your browser${refused ? `; ${refused} unconfirmed ${refused === 1 ? 'entry is' : 'entries are'} left out` : ''}.`}{' '}
          The list is kept in <a href={href.store} className="underline underline-offset-2 hover:text-accent">Shipyard’s own storage</a> on ms.computer.
        </p>
      </div>
      {shown.length > 0 && (
        <ul className="max-h-[420px] divide-y divide-line overflow-auto" data-lenis-prevent>
          {shown.slice(0, SHOWN).map((l) => {
            const v = of(l)
            const d = verdict(l)
            const good = d?.ok ? d : null
            return (
              <li key={id(l)} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 text-[14px]">
                <a href={href.track(l.owner, l.repo)} className="font-mono font-semibold text-ink hover:text-accent">
                  {l.owner}/{l.repo}
                </a>
                {good ? (
                  <>
                    <span className="inline-flex items-center gap-1.5 text-success">
                      <span aria-hidden>✓</span> confirmed by GitHub
                    </span>
                    <span className="text-muted">
                      <code className="font-mono text-[12.5px]">{good.sha.slice(0, 7)}</code> · {ago(good.when)}
                      {good.channel && ` · ${good.channel}`}
                    </span>
                    <span className="ml-auto flex gap-4">
                      {good.run && (
                        <a href={good.run} target="_blank" rel="noopener" className="text-accent hover:underline">
                          the run ↗
                        </a>
                      )}
                      {good.url && (
                        <a href={good.url} target="_blank" rel="noopener" className="font-semibold text-accent hover:underline">
                          open site ↗
                        </a>
                      )}
                    </span>
                  </>
                ) : v === 'asking' ? (
                  <span className="text-muted">asking GitHub…</span>
                ) : (
                  <span className="flex flex-wrap items-center gap-x-3 text-muted">
                    <span title={v && typeof v === 'object' && 'limit' in v ? v.limit : undefined}>{v && typeof v === 'object' && 'limit' in v ? `not checked: ${v.limit.split(/(?<=\.)\s/)[0]}` : 'not checked yet'}</span>
                    <button type="button" onClick={() => void ask(l)} className="min-h-[32px] font-semibold text-accent hover:underline">
                      Check on GitHub
                    </button>
                  </span>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
