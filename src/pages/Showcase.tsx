import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Flip } from 'gsap/Flip'
import { gsap, reduced, risen } from '../lib/motion'

gsap.registerPlugin(Flip)
import { BackLink } from '../components/BackLink'
import { CopyButton } from '../components/CopyButton'
import { DeployList } from '../components/DeployList'
import { useRows, useStore, type Store } from '../lib/deploys.ts'
import { directory, placeOf, type Place } from '../lib/directory.ts'
import { findPicture, shrinkPicture, usePictures } from '../lib/sitePicture.ts'
import { useSession } from '../lib/github/client.ts'
import { href, navigateTo } from '../lib/route'
import { ReportLink } from '../components/Report'
import { displayName, loadShowcase, TOPIC, type Listing } from '../lib/showcase'
import { label, personOf, siteFrom, summary, type Message, type Person, type Reaction } from '../lib/talk.ts'
import { useRead, useTalk } from '../lib/useTalk.ts'
import { keepDraft } from '../lib/draft.ts'
import { statusIndex, statusOfSite, type SiteStatus } from '../lib/siteStatus.ts'
import { useSummary } from '../lib/watch/data'
import { HealthLine } from '../components/talk/status'
import { Collapse } from '../components/Collapse'

function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000)
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  return `${Math.round(s / 86400)} d ago`
}

/**
 * The live site itself, shrunk into the card. Loaded only when the card
 * scrolls into view, sandboxed, and not clickable (the card links out).
 */
function LivePreview({ url, title }: { url: string; title: string }) {
  const box = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(0.3)
  const [show, setShow] = useState(false)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setScale(e.contentRect.width / 1280))
    ro.observe(el)
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) {
          setShow(true)
          io.disconnect()
        }
      },
      { rootMargin: '300px' },
    )
    io.observe(el)
    return () => {
      ro.disconnect()
      io.disconnect()
    }
  }, [])
  return (
    <div ref={box} className="relative aspect-[16/10] overflow-hidden border-b border-line bg-bg2">
      <span className="font-mono absolute inset-0 grid place-items-center text-xs text-muted">loading {url.replace('https://', '')}…</span>
      {show && (
        <iframe
          src={url}
          title={`${title} — live preview`}
          sandbox="allow-scripts allow-same-origin"
          referrerPolicy="no-referrer"
          loading="lazy"
          tabIndex={-1}
          aria-hidden="true"
          style={{ width: 1280, height: 800, transform: `scale(${scale})`, transformOrigin: '0 0' }}
          className="pointer-events-none absolute left-0 top-0 border-0 bg-surface"
        />
      )}
    </div>
  )
}

/** A plain card face, for a site with no picture that can't be shown in a frame. */
function Placeholder({ p }: { p: Place }) {
  return (
    <div className="relative isolate grid aspect-[16/10] place-items-center overflow-hidden border-b border-line bg-bg2">
      <div className="aurora opacity-70" aria-hidden />
      <div className="relative text-center">
        <span className="font-display mx-auto grid h-14 w-14 place-items-center rounded-2xl border border-line bg-surface text-[1.6rem] font-semibold text-accent shadow-card">
          {p.title.trim().charAt(0).toUpperCase() || '?'}
        </span>
        <span className="font-mono mt-3 block text-[12px] text-muted">{p.site}.ms.computer</span>
      </div>
    </div>
  )
}

/**
 * The card's picture: Shipyard's screenshot, else the site's own preview
 * picture (read by the probe), else one given when it was shared, else the live
 * site in a frame when it allows that, else a plain face.
 */
function Cover({ p, st, given }: { p: Place; st: SiteStatus; given?: string }) {
  const [broken, setBroken] = useState<string[]>([])
  const pics = [p.img && { src: p.img, top: true }, st.s?.image && { src: st.s.image, top: false }, given && { src: given, top: true }].filter(
    (x): x is { src: string; top: boolean } => Boolean(x) && !broken.includes((x as { src: string }).src),
  )
  const pic = pics[0]
  if (pic)
    return (
      <img
        src={pic.src}
        alt=""
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setBroken((b) => [...b, pic.src])}
        className={`aspect-[16/10] w-full border-b border-line bg-bg2 object-cover ${pic.top ? 'object-top' : 'object-center'}`}
      />
    )
  return st.s?.frames === false ? <Placeholder p={p} /> : <LivePreview url={p.url} title={p.title} />
}

function SiteCard({ p, st, given, messages, reactions, people, hidden, read, me }: { p: Place; st: SiteStatus; given?: string; messages: Message[] | undefined; reactions: Reaction[]; people: Map<string, Person>; hidden: ReadonlySet<string>; read: number; me: string | null }) {
  const l = p.listing
  const s = summary(messages, hidden)
  const unread = read ? (messages ?? []).filter((m) => m.at > read && m.by !== me && !hidden.has(m.by)).length : 0
  return (
    <article className="lift group relative flex flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-card">
      <Cover p={p} st={st} given={given} />
      <div className="flex flex-1 flex-col p-5">
        <div className="flex items-start justify-between gap-3">
          <h3 className="font-display text-[1.25rem] font-semibold leading-snug tracking-[-0.02em]">
            {/* the whole card is the link; the links inside sit above it */}
            <a href={href.site(p.site)} className="after:absolute after:inset-0 after:content-[''] group-hover:text-accent">{p.title}</a>
          </h3>
          {l?.viaShipyard && (
            <span title="Deploys on every push with Shipyard" className="shrink-0 rounded-full bg-accentSoft px-2 py-0.5 text-[11px] font-bold tracking-normal text-accent2">auto-deploys</span>
          )}
        </div>
        <div className="mt-1.5"><HealthLine st={st} /></div>
        {p.desc && <p className="mt-1.5 line-clamp-2 text-[14.5px] leading-relaxed text-muted">{p.desc}</p>}
        <p className="mt-2 flex flex-wrap items-center gap-x-3 text-[13px] text-muted">
          {p.author && <span>by {p.author}</span>}
          {p.added && <span>{p.addedByMe ? (st.seenUp ? 'shared by you' : 'shared by you · listed once it’s seen live') : 'shared by a visitor'}</span>}
          {l && <span>updated {ago(l.pushedAt)}</span>}
          {l && <a href={l.repoUrl} target="_blank" rel="noopener" className="relative z-10 inline-flex min-h-[28px] items-center hover:text-accent">code ↗</a>}
          {l?.viaShipyard && <a href={href.track(l.owner, l.repo)} className="relative z-10 inline-flex min-h-[28px] items-center hover:text-accent">deploys</a>}
          <a href={p.url} target="_blank" rel="noopener" className="relative z-10 ml-auto inline-flex min-h-[28px] items-center font-semibold text-accent hover:underline">open ↗</a>
        </p>
        <div className="mt-auto pt-4">
          <div className="border-t border-line pt-3">
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[14px]">
              {reactions.map((r) => (
                <span key={r.emoji} className="tabular-nums text-ink2">{r.emoji} {r.by.length}</span>
              ))}
              <span className="font-semibold text-ink">{s.messages ? `${s.messages} message${s.messages === 1 ? '' : 's'}` : 'Start the chat'}</span>
              {unread > 0 && <span className="rounded-full bg-accent px-2 py-px text-[12px] font-semibold text-white">{unread} new</span>}
            </p>
            {s.last && (
              <p className="mt-1 truncate text-[13.5px] text-muted">
                <strong className="font-semibold text-ink2">{label(personOf(people, s.last.by))}</strong> {s.last.text.replace(/\s+/g, ' ')}
              </p>
            )}
          </div>
        </div>
      </div>
    </article>
  )
}

type Find = { site: string; state: 'looking' } | { site: string; state: 'found'; src: string } | { site: string; state: 'none' }

/**
 * Anyone can add an ms.computer site, with an idea for its chat. It's listed
 * for everyone once the probe has seen it live. Its picture is found on the
 * site when there is one; if not, they're asked for a screenshot.
 */
function AddSite({ store, known: has, pictureOf }: { store: Store; known: (site: string) => boolean; pictureOf: (site: string) => string | null }) {
  const [text, setText] = useState('')
  const [idea, setIdea] = useState('')
  const [error, setError] = useState('')
  const [open, setOpen] = useState(false)
  const [find, setFind] = useState<Find | null>(null)
  const [upload, setUpload] = useState<{ site: string; data: string } | null>(null)
  const [shrinking, setShrinking] = useState(false)
  const [busy, setBusy] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const site = siteFrom(text)
  const already = site ? pictureOf(site) : null

  // once a whole address is typed, look for its picture
  useEffect(() => {
    if (!site || already) return void setFind(null)
    let alive = true
    const t = setTimeout(() => {
      setFind({ site, state: 'looking' })
      findPicture(site).then((src) => alive && setFind(src ? { site, state: 'found', src } : { site, state: 'none' }))
    }, 450)
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [site, already])

  const pick = async (f: File | undefined) => {
    if (!f || !site) return
    setError('')
    setShrinking(true)
    try {
      setUpload({ site, data: await shrinkPicture(f) })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setShrinking(false)
    }
  }

  const mine = upload && upload.site === site ? upload.data : null
  const found = find && find.site === site && find.state === 'found' ? find.src : null
  const go = async (e: FormEvent) => {
    e.preventDefault()
    if (!site) return setError('Only ms.computer sites: an address like my-site-a1234.ms.computer.')
    setBusy(true)
    try {
      if (!has(site)) await store.put('sites', site, 1).catch(() => {})
      if (!already && (mine || found)) await store.put('pictures', site, mine ? { d: mine } : { u: found }).catch(() => {})
    } finally {
      setBusy(false)
    }
    keepDraft(site, idea)
    navigateTo(href.site(site))
  }

  const thumb = 'aspect-[16/10] w-[132px] shrink-0 overflow-hidden rounded-lg border border-line bg-bg2'
  return (
    <form onSubmit={go} className="rounded-xl border border-line bg-surface p-4 sm:p-5">
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            setError('')
          }}
          onFocus={() => setOpen(true)}
          placeholder="Share a site: my-site-a1234.ms.computer"
          aria-label="An ms.computer address to share"
          autoCapitalize="off"
          spellCheck={false}
          className="rounded-lg min-w-0 flex-1 border border-line bg-bg px-4 py-3 text-[15px] outline-none transition-colors focus:border-accent"
        />
        <button type="submit" disabled={!text.trim() || busy || shrinking} className="btn-primary min-h-[48px] shrink-0 px-5 text-[15px] disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none">
          {busy ? 'Sharing…' : 'Share it'}
        </button>
      </div>
      {open && (
        <textarea
          value={idea}
          onChange={(e) => setIdea(e.target.value)}
          rows={2}
          maxLength={2000}
          placeholder="Your idea or what you think of it (optional): it opens the site’s chat"
          aria-label="Your idea for the site’s chat"
          className="rounded-lg mt-2 w-full resize-y border border-line bg-bg px-4 py-3 text-[15px] outline-none transition-colors focus:border-accent"
        />
      )}
      <Collapse open={Boolean(site)}>
        <div className="mt-3 flex items-center gap-4 rounded-lg border border-line bg-bg2/60 p-3" aria-live="polite">
          {already ? (
            <>
              <img src={already} alt="" referrerPolicy="no-referrer" className={`${thumb} object-cover object-top`} />
              <p className="text-[14px] text-ink2">This site already has a preview picture.</p>
            </>
          ) : mine ? (
            <>
              <img src={mine} alt="Your screenshot" className={`${thumb} object-cover object-top`} />
              <p className="text-[14px] text-ink2">
                <span className="font-medium text-ink">Your screenshot</span> will be the site’s picture.{' '}
                <button type="button" onClick={() => file.current?.click()} className="font-medium text-accent underline underline-offset-2">Change</button>{' · '}
                <button type="button" onClick={() => setUpload(null)} className="font-medium text-muted underline underline-offset-2 hover:text-ink">Remove</button>
              </p>
            </>
          ) : find?.site === site && find.state === 'found' ? (
            <>
              <img src={find.src} alt="" referrerPolicy="no-referrer" className={`${thumb} object-cover object-center`} />
              <p className="text-[14px] text-ink2">
                <span className="font-medium text-ink">Found the site’s preview picture.</span> It goes on the card.{' '}
                <button type="button" onClick={() => file.current?.click()} className="font-medium text-accent underline underline-offset-2">Use my own instead</button>
              </p>
            </>
          ) : find?.site === site && find.state === 'none' ? (
            <>
              <button
                type="button"
                onClick={() => file.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault()
                  void pick(e.dataTransfer.files[0])
                }}
                className={`${thumb} grid place-items-center border-dashed text-[12px] font-medium text-muted transition-colors hover:border-accent hover:text-accent`}
              >
                {shrinking ? 'Shrinking…' : '+ Add picture'}
              </button>
              <p className="text-[14px] text-ink2">
                <span className="font-medium text-ink">No preview picture on this site.</span> Add a screenshot so its card isn’t blank (optional; drop it here or click). It’s made small and kept with the site.
              </p>
            </>
          ) : (
            <>
              <span className={`${thumb} animate-pulse`} />
              <p className="text-[14px] text-muted">Looking for the site’s preview picture…</p>
            </>
          )}
        </div>
      </Collapse>
      <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => (void pick(e.target.files?.[0]), (e.target.value = ''))} />
      <p className={`mt-2 text-[13.5px] ${error ? 'text-danger' : 'text-muted'}`} role={error ? 'alert' : undefined}>
        {error || 'Only sites already live on ms.computer: it’s listed for everyone once Shipyard’s probe has seen it answer (it checks every 5 minutes).'}
      </p>
    </form>
  )
}

function GetListed() {
  const session = useSession()
  const repos = session ? `https://github.com/${session.viewer.login}?tab=repositories` : 'https://github.com'
  return (
    <div className="rounded-xl border border-accent/40 bg-surface p-6 md:p-7">
      <h2 className="font-display text-[1.4rem] font-semibold tracking-[-0.02em]">Add your repo and deploys</h2>
      <p className="mt-2 text-[15px] leading-relaxed text-muted">
        Tag your repo on GitHub and its card shows your code, your latest push and your deploys. Any ms.computer site
        counts, deployed with Shipyard or not.
      </p>
      <ol className="mt-5 space-y-4 text-[15px] text-ink2">
        <li className="flex gap-3">
          <span className="font-mono text-accent">1</span>
          <span>
            On your repo’s GitHub page, click ⚙ next to <em>About</em> and add the topic{' '}
            <code className="rounded-lg font-mono border border-line bg-bg2 px-1.5 py-0.5 text-[13px]">{TOPIC}</code>{' '}
            <CopyButton text={TOPIC} label="Copy" className="ml-1 align-middle" />
          </span>
        </li>
        <li className="flex gap-3">
          <span className="font-mono text-accent">2</span>
          <span>
            In the same box, set <em>Website</em> to your <span className="font-mono text-[13px]">…ms.computer</span> address.
            Deploying with Shipyard? Skip this — the showcase reads the address from your deploys.
          </span>
        </li>
        <li className="flex gap-3">
          <span className="font-mono text-accent">3</span>
          <span>That’s it. GitHub’s search picks it up within a few minutes, and it shows up here.</span>
        </li>
      </ol>
      <div className="mt-5 flex flex-wrap gap-2">
        <a href={repos} target="_blank" rel="noopener" className="rounded-lg border border-accent bg-accent px-4 py-2.5 text-sm font-semibold text-white hover:bg-accentHover">
          Open your repos on GitHub ↗
        </a>
        <a href={href.newSite()} className="rounded-lg border border-line bg-surface px-4 py-2.5 text-sm font-semibold hover:border-ink/30">
          No site yet? Start from a template
        </a>
      </div>
    </div>
  )
}

type Sort = 'talk' | 'new' | 'name'

// The tagged repos, kept for a while between visits: coming back to the page
// (Back from a site) then shows the cards in their final order at once, so
// the scroll lands where it was, and GitHub's 60-an-hour limit isn't spent
// on every visit.
const KEEP_MS = 10 * 60_000
let kept: { at: number; listings: Listing[] } | null = null
const keptListings = () => (kept && Date.now() - kept.at < KEEP_MS ? kept.listings : null)

export function Showcase() {
  const [listings, setListings] = useState<Listing[] | null>(keptListings)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<Sort>('talk')
  const store = useStore()
  const { rooms, people, reactions, hidden } = useTalk(store)
  const added = useRows(store, 'sites')
  const read = useRead()
  const { data: watch } = useSummary()
  const index = useMemo(() => statusIndex(watch?.summary), [watch])
  const st = (site: string) => statusOfSite(index, watch?.summary.generated, site)
  const pictures = usePictures(store, hidden)
  const pictureOf = (site: string) => placeOf(site).img ?? index.get(site)?.image ?? pictures.get(site) ?? null

  useEffect(() => {
    if (keptListings()) return
    let alive = true
    loadShowcase()
      .then((l) => {
        kept = { at: Date.now(), listings: l }
        if (alive) setListings(l)
      })
      .catch((e) => alive && setError((e as Error).message))
    return () => {
      alive = false
    }
  }, [])

  // a site someone shared shows for everyone once the probe has seen it live; before that, only to them
  const places = useMemo(() => directory(listings ?? [], added, (r) => displayName(r).replace(/^./, (c) => c.toUpperCase())).filter((p) => !p.added || p.addedByMe || statusOfSite(index, watch?.summary.generated, p.site).seenUp), [listings, added, index, watch])
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = places.filter((p) => !q || `${p.title} ${p.site} ${p.author ?? ''} ${p.desc ?? ''} ${p.tag ?? ''} ${p.listing?.repo ?? ''} ${p.listing?.language ?? ''}`.toLowerCase().includes(q))
    const last = (p: Place) => summary(rooms.get(p.site), hidden).last?.at ?? 0
    const pushed = (p: Place) => (p.listing ? Date.parse(p.listing.pushedAt) || 0 : 0)
    return list.sort((a, b) =>
      sort === 'name' ? a.title.localeCompare(b.title) : sort === 'new' ? pushed(b) - pushed(a) || a.title.localeCompare(b.title) : last(b) - last(a) || Number(Boolean(a.added)) - Number(Boolean(b.added)) || pushed(b) - pushed(a),
    )
  }, [places, query, sort, rooms, hidden])
  // when the order changes (a search, a new sort, data arriving), cards glide
  // to their new places instead of jumping: note where they were before React
  // moves them, then animate from there
  const grid = useRef<HTMLDivElement>(null)
  const order = shown.map((p) => p.site).join(' ')
  const was = useRef({ order, state: null as Flip.FlipState | null })
  if (was.current.order !== order && grid.current && !reduced()) {
    // only cards that have finished rising into view: one still waiting (or
    // mid-rise, or so new the reveal engine hasn't taken it in yet) would have
    // the reveal's inline opacity and transform recorded by Flip and put back
    // when it ends, leaving it invisible. Those just take their new place, and
    // rise when they come into view.
    const settled = [...grid.current.querySelectorAll<HTMLElement>(':scope > article')].filter(risen)
    was.current.state = settled.length ? Flip.getState(settled) : null
    // getState ends a glide still running, which takes "flipping" off; keep
    // the CSS transform transition off until the new glide has measured them
    for (const a of settled) a.classList.add('flipping')
  }
  useLayoutEffect(() => {
    const state = was.current.state
    was.current = { order, state: null }
    if (!state) return
    // "flipping" turns off the cards' CSS transform transition, which would fight the glide
    Flip.from(state, { duration: 0.65, ease: 'expo.inOut', stagger: { amount: 0.15 }, absolute: false, simple: true, prune: true, toggleClass: 'flipping' })
  }, [order])
  const homeless = (listings ?? []).filter((l) => !l.url)
  const messages = [...rooms.values()].reduce((n, l) => n + l.length, 0)

  return (
    <section className="px-5 pb-20 pt-10 md:px-8 md:pb-24 md:pt-14">
      <div className="mx-auto max-w-shell">
        <BackLink />
        <div className="mt-6 max-w-[760px]">
          <span className="eyebrow">Showcase</span>
          <h1 className="page-title">
            See what’s live. Tell them what you think.
          </h1>
          <p className="page-lead">
            Every ms.computer site here has its own page: try the site, react, and talk with whoever’s there. No account. The chat
            is kept on ms.computer itself, with no database.
          </p>
          <p className="font-mono mt-4 text-sm text-muted">
            {places.length} sites{messages > 0 && ` · ${messages} message${messages === 1 ? '' : 's'} from ${new Set([...rooms.values()].flat().map((m) => m.by)).size} people`}
          </p>
        </div>

        <div className="mt-9 flex flex-col gap-3 md:flex-row md:items-start">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find a site or a maker"
            aria-label="Find a site or a maker"
            className="rounded-lg min-w-0 flex-1 border border-line bg-surface px-4 py-3 text-[15px] outline-none focus:border-accent"
          />
          <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Order" className="rounded-lg border border-line bg-surface px-3 py-3 text-[15px] outline-none focus:border-accent">
            <option value="talk">Latest talk first</option>
            <option value="new">Latest push first</option>
            <option value="name">By name</option>
          </select>
        </div>
        {store && <div className="mt-4"><AddSite store={store} known={(s) => places.some((p) => p.site === s)} pictureOf={pictureOf} /></div>}
        {error && (
          <p className="rounded-xl mt-5 border border-dangerLine bg-dangerSoft p-4 text-[14.5px] text-danger">
            Repos tagged on GitHub aren’t shown: {error} <ReportLink preset={{ error }} className="text-danger" />
          </p>
        )}
        <div ref={grid} className="mt-7 grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-3">
          {shown.map((p) => (
            <SiteCard key={p.site} p={p} st={st(p.site)} given={pictures.get(p.site)} messages={rooms.get(p.site)} reactions={reactions.get(p.site) ?? []} people={people} hidden={hidden} read={Number(read[p.site]) || 0} me={store?.me ?? null} />
          ))}
        </div>
        {shown.length === 0 && <p className="mt-6 text-muted">Nothing matches “{query}”.</p>}
        {homeless.length > 0 && (
          <p className="mt-6 text-[14px] text-muted">
            Tagged, but with no ms.computer address found: {homeless.map((l, i) => <span key={l.repoUrl}>{i ? ', ' : ''}<a href={l.repoUrl} target="_blank" rel="noopener" className="underline underline-offset-2 hover:text-accent">{l.owner}/{l.repo}</a></span>)}. Set it as the repo’s Website{homeless.some((l) => l.unchecked) ? ', or try again when GitHub’s hourly limit resets' : ''}.
          </p>
        )}

        <div className="mt-16 grid gap-8 border-t border-line pt-12 lg:grid-cols-[minmax(0,1fr)_420px] lg:items-start">
          <DeployList />
          <GetListed />
        </div>
      </div>
    </section>
  )
}
