import { useMemo, useState, type FormEvent } from 'react'
import { BackLink } from '../components/BackLink'
import { Avatar, Name } from '../components/talk/bits'
import { useRows, useStore } from '../lib/deploys.ts'
import { placeOf } from '../lib/directory.ts'
import { newModeratorCode, signInModerator, signOutModerator, useModerator, type Moderator } from '../lib/moderator.ts'
import { href } from '../lib/route'
import { label, personOf, type Message, type Person } from '../lib/talk.ts'
import { useTalk } from '../lib/useTalk.ts'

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
    <form onSubmit={go} className="max-w-[520px] border border-line bg-white p-6">
      <h2 className="font-display text-[1.4rem] font-semibold tracking-[-0.02em]">Sign in as a moderator</h2>
      <p className="mt-1.5 text-[15px] leading-relaxed text-muted">For the site’s team. The code is checked in this browser against the moderator keys the site lists, and kept in this tab only: reloading signs you out.</p>
      <label htmlFor="mod-code" className="mt-4 block text-[14px] font-semibold">Moderator code</label>
      <input id="mod-code" type="password" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} className="font-mono mt-1.5 w-full border border-line px-3.5 py-3 text-[15px] outline-none focus:border-accent" />
      {error && <p className="mt-2 text-[14px] text-[#b3302a]" role="alert">{error}</p>}
      <button type="submit" disabled={busy || !code.trim()} className={`${btn} mt-4 border-accent bg-accent text-white hover:bg-[#7d4ff0]`}>{busy ? 'Checking…' : 'Sign in'}</button>
    </form>
  )
}

function NewCode() {
  const [made, setMade] = useState<{ code: string; key: string; id: string } | null>(null)
  const [copied, setCopied] = useState('')
  const copy = (what: string, text: string) => navigator.clipboard.writeText(text).then(() => setCopied(what), () => setCopied('Select it and copy it by hand'))
  return (
    <div className="max-w-[520px] border border-line bg-bg2 p-6">
      <h2 className="font-display text-[1.25rem] font-semibold tracking-[-0.02em]">A code for a new team member</h2>
      <p className="mt-1.5 text-[15px] leading-relaxed text-muted">Made here, in this browser; nothing is sent. The person keeps the code. The site lists only its public key, which goes into <code className="font-mono text-[13px]">store.config.json</code> under <code className="font-mono text-[13px]">admins</code> and works after the next deploy.</p>
      {!made ? (
        <button type="button" onClick={() => void newModeratorCode().then(setMade)} className={`${btn} mt-4 border-line bg-white hover:border-ink/30`}>Make a code</button>
      ) : (
        <div className="mt-4 space-y-4 text-[14.5px]">
          <div>
            <p className="font-semibold text-[#8f3b12]">1. The code: secret. Keep it in a password manager; it can’t be shown again.</p>
            <code className="font-mono mt-1.5 block break-all border border-line bg-white p-3 text-[12.5px]">{made.code}</code>
            <button type="button" onClick={() => copy('Code copied', made.code)} className={`${btn} mt-2 border-line bg-white hover:border-ink/30`}>Copy the code</button>
          </div>
          <div>
            <p className="font-semibold">2. The public key: safe to share. Send this one to whoever deploys the site.</p>
            <code className="font-mono mt-1.5 block break-all border border-line bg-white p-3 text-[12.5px]">{made.key}</code>
            <button type="button" onClick={() => copy('Public key copied', made.key)} className={`${btn} mt-2 border-line bg-white hover:border-ink/30`}>Copy the public key</button>
            <p className="mt-1.5 text-muted">Its ID: <span className="font-mono">#{made.id.slice(0, 5)}</span></p>
          </div>
          {copied && <p role="status" className="text-[#13804a]">{copied}</p>}
        </div>
      )}
    </div>
  )
}

function Queue({ mod }: { mod: Moderator }) {
  const store = useStore()
  const { rooms, people } = useTalk(store)
  const added = useRows(store, 'sites')
  const reacts = useRows(store, 'reacts')
  const names = useRows(store, 'people')
  const [who, setWho] = useState('')
  const [busy, setBusy] = useState('')
  const [done, setDone] = useState<string[]>([])
  const all = useMemo(() => [...rooms.values()].flat().sort((a, b) => b.at - a.at), [rooms])
  const q = who.trim().toLowerCase()
  const shown = all.filter((m) => !done.includes(m.ref) && (!q || `${label(personOf(people, m.by))} #${personOf(people, m.by).id} ${m.text} ${m.site}`.toLowerCase().includes(q))).slice(0, 200)
  const remove = async (m: Message) => {
    setBusy(m.ref)
    try {
      await (await mod.store.moderate('posts', m.by, m.key)).saved
      setDone((d) => [...d, m.ref])
    } finally {
      setBusy('')
    }
  }
  const removeAll = async (p: Person) => {
    if (!confirm(`Remove every message, reaction and the name of ${label(p)} (#${p.id.slice(0, 5)}), on every site? This can’t be undone.`)) return
    setBusy(p.by)
    const mine = all.filter((m) => m.by === p.by)
    for (const m of mine) await (await mod.store.moderate('posts', m.by, m.key)).saved
    for (const r of reacts) if (r.by === p.by && r.value !== null) await (await mod.store.moderate('reacts', r.by, r.key)).saved
    for (const r of names) if (r.by === p.by && r.value !== null) await (await mod.store.moderate('people', r.by, r.key)).saved
    setDone((d) => [...d, ...mine.map((m) => m.ref)])
    setBusy('')
  }
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 border border-[#13804a]/40 bg-[#f1faf4] px-5 py-3.5">
        <p className="text-[15px]">Moderating with key <span className="font-mono">#{mod.id.slice(0, 5)}</span>. On every chat page, messages get <strong>Remove for everyone</strong>.</p>
        <button type="button" onClick={signOutModerator} className={`${btn} border-line bg-white hover:border-ink/30`}>Sign out</button>
      </div>
      <div className="mt-6 flex flex-wrap items-end justify-between gap-3">
        <h2 className="font-display text-[1.4rem] font-semibold tracking-[-0.02em]">Latest messages, every site ({all.length})</h2>
        <input value={who} onChange={(e) => setWho(e.target.value)} placeholder="Filter by name, #ID, text or site" aria-label="Filter messages" className="w-full max-w-[340px] border border-line px-3.5 py-2.5 text-[15px] outline-none focus:border-accent" />
      </div>
      {added.length > 0 && <p className="mt-2 text-[14px] text-muted">Sites added by visitors: {added.filter((r) => r.value === 1).map((r) => r.key).join(', ') || 'none'}</p>}
      <ul className="mt-4 divide-y divide-line border border-line bg-white">
        {shown.map((m) => {
          const p = personOf(people, m.by)
          return (
            <li key={m.ref} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start">
              <Avatar p={p} size={30} />
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-baseline gap-x-2 text-[14px]">
                  <Name p={p} />
                  <a href={href.site(m.site, m.ref)} className="text-[13px] text-accent hover:underline">{placeOf(m.site).title}</a>
                  <span className="text-[12.5px] text-muted">{when(m.at)}</span>
                </p>
                <p className="mt-0.5 whitespace-pre-wrap break-words text-[15px]">{m.text.length > 400 ? `${m.text.slice(0, 400)}…` : m.text}</p>
              </div>
              <div className="flex shrink-0 gap-2">
                <button type="button" disabled={Boolean(busy)} onClick={() => void remove(m)} className={`${btn} border-[#e6b3ae] bg-white text-[#b3302a] hover:border-[#b3302a]`}>{busy === m.ref ? 'Removing…' : 'Remove'}</button>
                <button type="button" disabled={Boolean(busy)} onClick={() => void removeAll(p)} className={`${btn} border-line bg-white text-ink2 hover:border-ink/30`}>{busy === p.by ? 'Removing…' : 'All from them'}</button>
              </div>
            </li>
          )
        })}
        {shown.length === 0 && <li className="px-4 py-6 text-muted">Nothing to show.</li>}
      </ul>
    </div>
  )
}

/** #/moderate — not linked anywhere; for the site's team. */
export function Moderate() {
  const mod = useModerator()
  return (
    <section className="px-6 py-12 md:px-14 md:py-16">
      <div className="mx-auto max-w-shell">
        <BackLink />
        <h1 className="font-display mt-5 text-[clamp(2rem,4.5vw,3rem)] font-medium tracking-[-0.035em]">Moderation</h1>
        <p className="mt-2 max-w-[64ch] text-[16px] leading-relaxed text-muted">
          A moderator code is apart from any chat name: changing your name never makes anyone a moderator, and moderating doesn’t need a name. What’s removed is removed for everyone, for good, and the
          removal is signed with the moderator key.
        </p>
        <div className="mt-8">{mod ? <Queue mod={mod} /> : <div className="grid gap-6 lg:grid-cols-2 lg:items-start"><SignIn /><NewCode /></div>}</div>
      </div>
    </section>
  )
}
