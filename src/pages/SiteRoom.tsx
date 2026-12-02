import { useEffect, useMemo, useRef, useState } from 'react'
import { BackLink } from '../components/BackLink'
import { ReportLink } from '../components/Report'
import { Chat } from '../components/talk/Chat'
import { Avatar, ReactionChips, share } from '../components/talk/bits'
import { IdentityDialog } from '../components/talk/Identity'
import { useRows, useStore } from '../lib/deploys.ts'
import { hiddenSite, placeOf } from '../lib/directory.ts'
import { href } from '../lib/route'
import { checkStore, STORE_APP, type StoreCheck } from '../lib/storeCheck.ts'
import { useModerator } from '../lib/moderator.ts'
import { statusIndex, statusOfSite } from '../lib/siteStatus.ts'
import { useSummary } from '../lib/watch/data'
import { HealthPanel } from '../components/talk/status'
import { label, personOf, SITE_REACTIONS, type Row } from '../lib/talk.ts'
import { react, unhideAll, useHere, useTalk } from '../lib/useTalk.ts'

const span = (ms: number) => (ms < 90_000 ? 'a minute' : ms < 5_400_000 ? `${Math.round(ms / 60_000)} min` : ms < 172_800_000 ? `${Math.round(ms / 3_600_000)} h` : `${Math.round(ms / 86_400_000)} days`)

/** The site itself, usable. Its own page in a frame that can't move this one. */
function LiveSite({ url, title }: { url: string; title: string }) {
  if (new URL(url).host === location.host) return <div className="grid h-full place-items-center bg-bg2 p-8 text-center text-muted">You’re on it right now.</div>
  return (
    <iframe
      src={url}
      title={`${title}, running live`}
      sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads"
      allow="fullscreen; clipboard-write"
      referrerPolicy="no-referrer"
      className="h-full w-full border-0 bg-surface"
    />
  )
}

function StoredHow({ site, count }: { site: string; count: number }) {
  const [check, setCheck] = useState<StoreCheck | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = async () => {
    setBusy(true)
    setError('')
    try {
      setCheck(await checkStore(STORE_APP))
    } catch (e) {
      setError((e as Error).message)
    }
    setBusy(false)
  }
  const mine = check ? [...check.heldBy].filter(([k]) => k.startsWith('posts ') && k.includes(`/${site}:`)) : []
  return (
    <details className="rounded-lg border border-line bg-bg2" onToggle={(e) => (e.currentTarget as HTMLDetailsElement).open && !check && void run()}>
      <summary className="flex min-h-[48px] cursor-pointer items-center px-4 text-[15px] font-semibold text-ink">No database: how this chat is stored</summary>
      <div className="border-t border-line p-4 text-[14.5px] leading-relaxed text-muted sm:p-5">
        <p className="max-w-[72ch]">
          ms.computer runs this site as three copies that can’t talk to each other and start empty after every update. Each message is signed by its writer’s browser and sent to
          all three. Visitors’ browsers keep a copy and give back what a replica lost, and each deploy carries everything into the new version.
        </p>
        <ul className="mt-4 grid gap-2 sm:grid-cols-3">
          {[0, 1, 2].map((i) => {
            const r = check?.replicas[i]
            return (
              <li key={i} className="rounded-lg border border-line bg-surface px-4 py-3">
                <span className="flex items-center gap-2 font-semibold text-ink">
                  <span aria-hidden className={`h-2 w-2 rounded-full ${r ? 'bg-success' : 'bg-line'}`} />
                  Replica <code className="font-mono font-normal">{r ? r.id.slice(0, 6) : busy ? '······' : '—'}</code>
                </span>
                <span className="mt-0.5 block">
                  {r ? `Holds ${mine.filter(([, ids]) => ids.includes(r.id)).length} of this page’s ${count} message${count === 1 ? '' : 's'}; up for ${span(r.upMs)}` : busy ? 'asking…' : check ? 'didn’t answer' : ''}
                </span>
              </li>
            )
          })}
        </ul>
        {check && (
          <p className="mt-3 text-ink2">
            Your browser checked {check.signed} of {check.entries} signatures in {(check.ms / 1000).toFixed(1)} s{check.bad ? `; ${check.bad} were wrong and are ignored` : ''}.
            {check.older > 0 && ` ${check.older} ${check.older === 1 ? 'entry is' : 'entries are'} older than every replica running now.`}
          </p>
        )}
        {error && <p className="mt-3 text-danger">Couldn’t ask the replicas: {error}.</p>}
        <p className="mt-3 flex flex-wrap gap-x-5 gap-y-1">
          <button type="button" onClick={() => void run()} disabled={busy} className="min-h-[36px] font-semibold text-accent hover:underline disabled:opacity-50">{busy ? 'Checking…' : 'Check again'}</button>
          <a href={href.store} className="inline-flex min-h-[36px] items-center font-semibold text-accent hover:underline">Give your own app storage</a>
        </p>
      </div>
    </details>
  )
}

const LATER = 'shipyard:talk:later'
const later = {
  get: () => {
    try {
      return sessionStorage.getItem(LATER) === '1'
    } catch {
      return false
    }
  },
  set: () => {
    try {
      sessionStorage.setItem(LATER, '1')
    } catch {
      /* private window */
    }
  },
}

export function SiteRoom({ site, message }: { site: string; message?: string }) {
  const place = useMemo(() => placeOf(site), [site])
  const store = useStore()
  const { rooms, people, reactions, reacts, hidden } = useTalk(store)
  const added = useRows(store, 'sites')
  const me = store ? people.get(store.me) : undefined
  const named = Boolean(me?.name)
  const { here, typing, onTyping, onStopped } = useHere(store, site, named)
  const [dialog, setDialog] = useState<'first' | 'edit' | null>(null)
  const then = useRef<(() => void) | null>(null)
  const [tab, setTab] = useState<'chat' | 'site'>('chat')
  const mod = useModerator()
  const { data: watch } = useSummary()
  const st = useMemo(() => statusOfSite(statusIndex(watch?.summary), watch?.summary.generated, site), [watch, site])
  const [copied, setCopied] = useState('')

  const messages = useMemo(() => (rooms.get(site) ?? []).filter((m) => !hidden.has(m.by)), [rooms, site, hidden])
  const siteReactions = reactions.get(site) ?? []

  useEffect(() => {
    document.title = `${place.title}: chat and feedback · Shipyard`
    return () => {
      document.title = 'Shipyard — deploy GitHub repos to ms.computer on every push'
    }
  }, [place.title])
  // The first time: ask for a name. After a moment, so an ID brought from
  // another device has time to arrive with its name.
  const asked = useRef(false)
  useEffect(() => {
    if (!store || named || asked.current || later.get()) return
    const t = setTimeout(() => {
      if (asked.current) return
      asked.current = true
      setDialog('first')
    }, 1200)
    return () => clearTimeout(t)
  }, [store, named])

  const withName = (f: () => void) => {
    if (named) return f()
    then.current = f
    setDialog('first')
  }
  // what they were about to do goes ahead once the name is there
  useEffect(() => {
    if (!named || !then.current) return
    const f = then.current
    then.current = null
    f()
  }, [named])

  const shareRoom = async () => {
    const r = await share(`${place.title} on ms.computer`, href.site(site))
    setCopied(r === 'copied' ? 'Link copied' : r === 'failed' ? 'Couldn’t copy' : '')
    setTimeout(() => setCopied(''), 2000)
  }
  if (hiddenSite(site)) return <section className="px-6 py-20 text-center text-muted md:px-14">This site’s maker asked not to have a page here.</section>

  return (
    <section className="px-4 py-6 sm:px-6 md:px-10">
      <div className="mx-auto max-w-frame">
        <BackLink />
        {mod && <p className="rounded-lg mt-3 border border-success/40 bg-successSoft px-4 py-2 text-[14px]">Moderating with key <span className="font-mono">#{mod.id.slice(0, 5)}</span>: messages have <strong>Remove for everyone</strong>. <a href={href.moderate} className="font-semibold text-accent underline underline-offset-2">Moderation</a></p>}
        <div className="mt-2 flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
          <div className="min-w-0 max-w-[68ch]">
            <h1 className="font-display text-[clamp(1.8rem,4vw,2.7rem)] font-medium leading-[1.05] tracking-[-0.035em]">{place.title}</h1>
            <p className="mt-1.5 text-[15.5px] leading-relaxed text-muted">
              {place.author && <>by <strong className="text-ink2">{place.author}</strong>. </>}
              {place.desc ?? (added.some((r) => r.key === site) ? 'Shared by someone in the community.' : 'A site on ms.computer.')}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => void shareRoom()} className="rounded-lg min-h-[44px] border border-line bg-surface px-4 text-[15px] font-semibold hover:border-ink/30">{copied || 'Share this page'}</button>
            <a href={place.url} target="_blank" rel="noopener" className="rounded-lg inline-flex min-h-[44px] items-center border border-accent bg-accent px-4 text-[15px] font-semibold text-white hover:bg-accentHover">Open the site ↗</a>
          </div>
        </div>

        {store && (
          <div className="mt-4 flex flex-wrap items-center gap-2" role="group" aria-label={`What people think of ${place.title}`}>
            {SITE_REACTIONS.map(([emoji, what]) => {
              const r = siteReactions.find((x) => x.emoji === emoji)
              return r ? (
                <span key={emoji} title={what} className="contents">
                  <ReactionChips size="lg" list={[r]} names={(by) => label(personOf(people, by))} onToggle={(e) => withName(() => void react(store, reacts as Row[], site, e).catch(() => {}))} />
                </span>
              ) : (
                <button key={emoji} type="button" onClick={() => withName(() => void react(store, reacts as Row[], site, emoji).catch(() => {}))} className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-dashed border-line bg-surface px-3 text-[14px] text-muted hover:border-ink/30 hover:text-ink">
                  <span aria-hidden className="text-[15px]">{emoji}</span> {what}
                </button>
              )
            })}
          </div>
        )}

        <div className="rounded-lg mt-4 flex border border-b-0 border-line text-[15px] font-semibold lg:hidden" role="tablist">
          {(['chat', 'site'] as const).map((t) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`min-h-[46px] flex-1 ${tab === t ? 'bg-ink text-white' : 'bg-surface text-ink2'}`}>
              {t === 'chat' ? `Chat${messages.length ? ` · ${messages.length}` : ''}` : 'The site'}
            </button>
          ))}
        </div>

        <div className="rounded-lg grid grid-cols-[minmax(0,1fr)] border border-line lg:mt-4 lg:h-[clamp(500px,calc(100vh-300px),900px)] lg:grid-cols-[minmax(0,1fr)_minmax(400px,460px)]">
          <div className={`${tab === 'site' ? 'h-[72vh]' : 'hidden'} min-h-0 lg:block lg:h-full`}>
            <div className="flex h-full flex-col">
              <p className="font-mono truncate border-b border-line bg-bg2 px-4 py-2 text-[12.5px] text-muted">{place.url.replace('https://', '')}</p>
              <div className="min-h-0 flex-1"><LiveSite url={place.url} title={place.title} /></div>
            </div>
          </div>
          <div className={`${tab === 'chat' ? 'h-[calc(100dvh-140px)] min-h-[440px]' : 'hidden'} min-h-0 flex-col lg:flex lg:h-full lg:min-h-0 lg:border-l lg:border-line ${tab === 'chat' ? 'flex' : ''}`}>
            <div className="flex min-h-[52px] items-center justify-between gap-3 border-b border-line bg-bg2 px-4 py-1.5">
              <div className="flex min-w-0 items-center gap-2 text-[14px] text-muted">
                {here.length > 0 ? (
                  <>
                    <span className="flex -space-x-1.5" aria-hidden>{here.slice(0, 4).map((by) => <Avatar key={by} p={personOf(people, by)} size={24} />)}</span>
                    <span title={here.map((by) => label(personOf(people, by))).join(', ')}><strong className="text-ink">{here.length}</strong> here now</span>
                  </>
                ) : (
                  <span>{messages.length ? `${new Set(messages.map((m) => m.by)).size} people` : 'Chat'}</span>
                )}
                {hidden.size > 0 && <button type="button" onClick={unhideAll} className="ml-1 text-[13px] underline underline-offset-2 hover:text-ink">show {hidden.size} hidden</button>}
              </div>
              {store && (
                <button type="button" onClick={() => setDialog(named ? 'edit' : 'first')} className="flex min-h-[40px] min-w-0 items-center gap-2 px-2 text-[14px] font-semibold text-ink hover:bg-surface" title="Your name, picture and ID">
                  {me?.name ? <><Avatar p={me} size={26} /><span className="truncate">{me.name}</span><span className="text-[12.5px] font-normal text-muted">edit</span></> : 'Set your name'}
                </button>
              )}
            </div>
            <div className="min-h-0 flex-1">
              {store === undefined && <p className="p-6 text-muted">Opening the chat…</p>}
              {store === null && <p className="p-6 text-muted">The chat isn’t reachable right now. Reload in a moment.</p>}
              {store && (
                <Chat
                  key={`${site} ${store.me}`}
                  store={store}
                  site={site}
                  messages={messages}
                  people={people}
                  reactions={reactions}
                  reacts={reacts}
                  here={here}
                  typing={typing}
                  onTyping={onTyping}
                  onStopped={onStopped}
                  withName={withName}
                  target={message}
                  moderator={mod?.store ?? null}
                />
              )}
            </div>
          </div>
        </div>

        <div className="mt-5 grid gap-5 lg:grid-cols-2 lg:items-start">
          <HealthPanel st={st} hours={watch?.summary.hours ?? []} site={site} generated={watch?.summary.generated} />
          {store && <StoredHow site={site} count={messages.length} />}
        </div>
        <p className="mt-4 max-w-[80ch] text-[13.5px] leading-relaxed text-muted">
          Everything here is public and written by visitors, not by Shipyard or {place.title}. Names are picked by their owners and aren’t verified; point at one to see its full ID. Is this your site, and you don’t want a page
          here? <ReportLink preset={{ details: [`Please remove the page for ${place.url}`] }} className="font-semibold text-accent" /> and it’s taken down.
        </p>
      </div>
      {dialog && store && (
        <IdentityDialog
          store={store}
          people={people}
          first={dialog === 'first'}
          onClose={() => {
            setDialog(null)
            asked.current = true
            // back to what they were writing (the dialog leaves before it can give the focus back)
            requestAnimationFrame(() => {
              const box = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message"]')
              if (box?.value) {
                box.focus()
                box.setSelectionRange(box.value.length, box.value.length)
              }
            })
            if (!named) later.set()
            // closed without a name: what was waiting for one is dropped
            setTimeout(() => {
              then.current = null
            }, 1500)
          }}
        />
      )}
    </section>
  )
}
