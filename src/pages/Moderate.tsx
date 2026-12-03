import { useMemo, useState, type FormEvent } from 'react'
import { BackLink } from '../components/BackLink'
import { Avatar, Name } from '../components/talk/bits'
import { useRows, useStore } from '../lib/deploys.ts'
import { placeOf } from '../lib/directory.ts'
import { signInModerator, signOutModerator, useModerator, type Moderator } from '../lib/moderator.ts'
import { href } from '../lib/route'
import { label, personOf, type Message, type Person } from '../lib/talk.ts'
import { useTalk } from '../lib/useTalk.ts'
import { statusIndex, statusOfSite } from '../lib/siteStatus.ts'
import { useSummary } from '../lib/watch/data'
import { HealthLine } from '../components/talk/status'

const when = (t: number) => new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
const btn = 'min-h-[44px] border px-4 text-[15px] font-semibold disabled:opacity-45'

function SignIn() {
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const go = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await signInModerator(code)
      setCode('')
    } catch (err) {
      const m = (err as Error).message
      setError(m[0].toUpperCase() + m.slice(1) + '.')
    }
    setBusy(false)
  }
  return (
    <form onSubmit={go} className="rounded-xl max-w-[520px] border border-line bg-surface p-6">
      <h2 className="font-display text-[1.4rem] font-semibold tracking-[-0.02em]">Sign in as a moderator</h2>
      <p className="mt-1.5 text-[15px] leading-relaxed text-muted">For the site’s team. The code is checked in this browser against the moderator keys the site lists, and kept in this tab only: reloading signs you out.</p>
      <label htmlFor="mod-code" className="mt-4 block text-[14px] font-semibold">Moderator code</label>
      <input id="mod-code" type="password" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} className="rounded-lg font-mono mt-1.5 w-full border border-line px-3.5 py-3 text-[15px] outline-none focus:border-accent" />
      {error && <p className="mt-2 text-[14px] text-danger" role="alert">{error}</p>}
      <button type="submit" disabled={busy || !code.trim()} className={`${btn} mt-4 border-accent bg-accent text-white hover:bg-accentHover`}>{busy ? 'Checking…' : 'Sign in'}</button>
    </form>
  )
}

type Tab = 'messages' | 'sites' | 'people'

function Queue({ mod }: { mod: Moderator }) {
  const store = useStore()
  const { rooms, people, reactions } = useTalk(store)
  const added = useRows(store, 'sites')
  const pictures = useRows(store, 'pictures')
  const reacts = useRows(store, 'reacts')
  const names = useRows(store, 'people')
  const { data } = useSummary()
  const index = useMemo(() => statusIndex(data?.summary), [data])
  const [tab, setTab] = useState<Tab>('messages')
  const [who, setWho] = useState('')
  const [site, setSite] = useState<string | null>(null)
  const [busy, setBusy] = useState('')
  const [done, setDone] = useState<string[]>([])
  const all = useMemo(() => [...rooms.values()].flat().filter((m) => !done.includes(m.ref)).sort((a, b) => b.at - a.at), [rooms, done])
  const q = who.trim().toLowerCase()
  const matches = (m: Message) => !q || `${label(personOf(people, m.by))} #${personOf(people, m.by).id} ${m.text} ${m.site} ${placeOf(m.site).title}`.toLowerCase().includes(q)

  const take = async (c: string, by: string, k: string) => (await mod.store.moderate(c, by, k)).saved
  const remove = async (m: Message) => {
    setBusy(m.ref)
    try {
      await take('posts', m.by, m.key)
      setDone((d) => [...d, m.ref])
    } finally {
      setBusy('')
    }
  }
  const removeAll = async (p: Person) => {
    if (!confirm(`Remove every message, reaction and the name of ${label(p)} (#${p.id.slice(0, 5)}), on every site? This can’t be undone.`)) return
    setBusy(p.by)
    try {
      const mine = all.filter((m) => m.by === p.by)
      for (const m of mine) await take('posts', m.by, m.key)
      for (const r of reacts) if (r.by === p.by && r.value !== null) await take('reacts', r.by, r.key)
      for (const r of names) if (r.by === p.by && r.value !== null) await take('people', r.by, r.key)
      setDone((d) => [...d, ...mine.map((m) => m.ref)])
    } finally {
      setBusy('')
    }
  }
  const clearSite = async (s: string) => {
    if (!confirm(`Remove every message, reaction and shared picture on ${placeOf(s).title}'s page${added.some((r) => r.key === s) ? ', and the page itself' : ''}? This can’t be undone.`)) return
    setBusy(s)
    try {
      const mine = all.filter((m) => m.site === s)
      for (const m of mine) await take('posts', m.by, m.key)
      for (const r of reacts) if ((r.key === s || r.key.startsWith(`${s}:`)) && r.value !== null) await take('reacts', r.by, r.key)
      for (const r of added) if (r.key === s && r.value !== null) await take('sites', r.by, r.key)
      for (const r of pictures) if (r.key === s && r.value !== null) await take('pictures', r.by, r.key)
      setDone((d) => [...d, ...mine.map((m) => m.ref)])
    } finally {
      setBusy('')
    }
  }
  const download = () => {
    const rows = [...all].reverse().map((m) => ({ site: m.site, at: new Date(m.at).toISOString(), name: label(personOf(people, m.by)), id: personOf(people, m.by).id, text: m.text, edited: m.edited, reply: m.reply, ref: m.ref }))
    const url = URL.createObjectURL(new Blob([JSON.stringify({ exported: new Date().toISOString(), messages: rows }, null, 1)], { type: 'application/json' }))
    const a = Object.assign(document.createElement('a'), { href: url, download: `chat-history-${new Date().toISOString().slice(0, 10)}.json` })
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const sites = useMemo(() => {
    const keys = new Set([...rooms.keys(), ...added.filter((r) => r.value === 1).map((r) => r.key), ...reactions.keys()].map((k) => k.split(':')[0]))
    return [...keys].map((s) => {
      const ms = all.filter((m) => m.site === s)
      return { site: s, messages: ms.length, people: new Set(ms.map((m) => m.by)).size, last: ms[0]?.at ?? 0, reacts: (reactions.get(s) ?? []).reduce((n, r) => n + r.by.length, 0), added: added.find((r) => r.key === s && r.value === 1) }
    }).sort((a, b) => b.last - a.last)
  }, [rooms, added, reactions, all])
  const crowd = useMemo(() => {
    const by = new Map<string, { p: Person; n: number; last: number; sites: Set<string> }>()
    for (const m of all) {
      const x = by.get(m.by) ?? { p: personOf(people, m.by), n: 0, last: 0, sites: new Set<string>() }
      x.n++
      x.last = Math.max(x.last, m.at)
      x.sites.add(m.site)
      by.set(m.by, x)
    }
    for (const p of people.values()) if (!by.has(p.by)) by.set(p.by, { p, n: 0, last: 0, sites: new Set() })
    return [...by.values()].sort((a, b) => b.n - a.n || b.last - a.last)
  }, [all, people])

  const row = (m: Message, withSite = true) => {
    const p = personOf(people, m.by)
    return (
      <li key={m.ref} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start">
        <Avatar p={p} size={30} />
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-baseline gap-x-2 text-[14px]">
            <Name p={p} />
            {withSite && <a href={href.site(m.site, m.ref)} className="text-[13px] text-accent hover:underline">{placeOf(m.site).title}</a>}
            <span className="text-[12.5px] text-muted">{when(m.at)}{m.edited ? ' · edited' : ''}</span>
          </p>
          <p className="mt-0.5 whitespace-pre-wrap break-words text-[15px]">{m.text.length > 600 ? `${m.text.slice(0, 600)}…` : m.text}</p>
        </div>
        <div className="flex shrink-0 gap-2">
          <button type="button" disabled={Boolean(busy)} onClick={() => void remove(m)} className={`${btn} border-dangerLine bg-surface text-danger hover:border-danger`}>{busy === m.ref ? 'Removing…' : 'Remove'}</button>
          <button type="button" disabled={Boolean(busy)} onClick={() => void removeAll(p)} className={`${btn} border-line bg-surface text-ink2 hover:border-ink/30`}>{busy === p.by ? 'Removing…' : 'All from them'}</button>
        </div>
      </li>
    )
  }
  const tabBtn = (t: Tab, text: string) => (
    <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => { setTab(t); setSite(null) }} className={`min-h-[44px] px-4 text-[15px] font-semibold ${tab === t ? 'bg-ink text-white' : 'bg-surface text-ink2 hover:bg-bg2'}`}>{text}</button>
  )

  return (
    <div>
      <div className="rounded-lg flex flex-wrap items-center justify-between gap-3 border border-success/40 bg-successSoft px-5 py-3.5">
        <p className="text-[15px]">Signed in with moderator key <span className="font-mono">#{mod.id.slice(0, 5)}</span>. Chat pages show <strong>Remove for everyone</strong> while this tab is open.</p>
        <div className="flex gap-2">
          <button type="button" onClick={download} className={`${btn} border-line bg-surface hover:border-ink/30`}>Download all history</button>
          <button type="button" onClick={signOutModerator} className={`${btn} border-line bg-surface hover:border-ink/30`}>Sign out</button>
        </div>
      </div>
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <div className="rounded-lg flex border border-line" role="tablist">
          {tabBtn('messages', `Messages · ${all.length}`)}
          {tabBtn('sites', `Sites · ${sites.length}`)}
          {tabBtn('people', `People · ${crowd.length}`)}
        </div>
        <input value={who} onChange={(e) => setWho(e.target.value)} placeholder="Filter by name, #ID, text or site" aria-label="Filter" className="rounded-lg w-full max-w-[340px] border border-line px-3.5 py-2.5 text-[15px] outline-none focus:border-accent" />
      </div>

      {tab === 'messages' && (
        <ul className="mt-4 divide-y divide-line border border-line bg-surface">
          {all.filter(matches).slice(0, 300).map((m) => row(m))}
          {all.filter(matches).length === 0 && <li className="px-4 py-6 text-muted">Nothing to show.</li>}
        </ul>
      )}

      {tab === 'sites' && !site && (
        <div className="rounded-lg mt-4 overflow-x-auto border border-line bg-surface">
          <table className="w-full min-w-[720px] text-left text-[14.5px]">
            <thead className="bg-bg2 text-[13px] text-muted">
              <tr>{['Site', 'Status', 'Messages', 'People', 'Reactions', 'Last message', ''].map((h) => <th key={h} className="px-4 py-2.5 font-semibold">{h}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-line">
              {sites.filter((x) => !q || `${x.site} ${placeOf(x.site).title}`.toLowerCase().includes(q)).map((x) => (
                <tr key={x.site}>
                  <td className="px-4 py-2.5"><button type="button" onClick={() => setSite(x.site)} className="font-semibold text-accent hover:underline">{placeOf(x.site).title}</button>{x.added && <span className="ml-2 text-[12.5px] text-muted">added by {label(personOf(people, x.added.by))}</span>}</td>
                  <td className="px-4 py-2.5"><HealthLine st={statusOfSite(index, data?.summary.generated, x.site)} /></td>
                  <td className="px-4 py-2.5 tabular-nums">{x.messages}</td>
                  <td className="px-4 py-2.5 tabular-nums">{x.people}</td>
                  <td className="px-4 py-2.5 tabular-nums">{x.reacts}</td>
                  <td className="px-4 py-2.5 text-muted">{x.last ? when(x.last) : '—'}</td>
                  <td className="px-4 py-2.5 text-right"><button type="button" disabled={Boolean(busy)} onClick={() => void clearSite(x.site)} className="min-h-[36px] text-[14px] font-semibold text-danger hover:underline disabled:opacity-45">{busy === x.site ? 'Removing…' : 'Clear'}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {tab === 'sites' && site && (
        <div className="mt-4">
          <p className="flex flex-wrap items-center gap-4 text-[15px]">
            <button type="button" onClick={() => setSite(null)} className="text-accent hover:underline">← All sites</button>
            <strong>{placeOf(site).title}</strong>
            <a href={href.site(site)} className="text-accent hover:underline">Open its page</a>
          </p>
          <ul className="mt-3 divide-y divide-line border border-line bg-surface">
            {all.filter((m) => m.site === site && matches(m)).reverse().map((m) => row(m, false))}
            {all.filter((m) => m.site === site).length === 0 && <li className="px-4 py-6 text-muted">No messages.</li>}
          </ul>
        </div>
      )}

      {tab === 'people' && (
        <ul className="mt-4 divide-y divide-line border border-line bg-surface">
          {crowd.filter((x) => !q || `${label(x.p)} #${x.p.id}`.toLowerCase().includes(q)).map((x) => (
            <li key={x.p.by} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <Avatar p={x.p} size={30} />
              <span className="min-w-0 flex-1 text-[14.5px]"><Name p={x.p} /> <span className="font-mono text-[12px] text-muted">full ID {x.p.id}</span></span>
              <span className="text-[14px] text-muted">{x.n} message{x.n === 1 ? '' : 's'} on {x.sites.size} site{x.sites.size === 1 ? '' : 's'}{x.last ? `, last ${when(x.last)}` : ''}</span>
              <button type="button" disabled={Boolean(busy)} onClick={() => void removeAll(x.p)} className={`${btn} border-dangerLine bg-surface text-danger hover:border-danger`}>{busy === x.p.by ? 'Removing…' : 'Remove all from them'}</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** /moderate — not linked anywhere; for the site's team. */
export function Moderate() {
  const mod = useModerator()
  return (
    <section className="px-6 py-12 md:px-14 md:py-16">
      <div className="mx-auto max-w-shell">
        <BackLink />
        <h1 className="page-title">Chat admin</h1>
        <p className="mt-2 max-w-[64ch] text-[16px] leading-relaxed text-muted">
          For the site’s team: every site’s chat, its people and its history in one place. A moderator code is apart from any chat name, so a name never makes anyone a moderator. What’s
          removed is removed for everyone, for good.
        </p>
        <div className="mt-8">{mod ? <Queue mod={mod} /> : <SignIn />}</div>
      </div>
    </section>
  )
}
