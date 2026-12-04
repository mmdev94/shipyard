import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Hero } from '../components/Hero'
import { Features } from '../components/Features'
import { Gallery } from '../components/Gallery'
import { Faq } from '../components/Faq'
import { Logo } from '../components/Logo'
import { Collapse } from '../components/Collapse'
import { Hover, hoverProps, linkClass, useGlide } from '../components/Nav'
import { MotionStatus } from '../components/MotionSwitch'
import { ReactionChips } from '../components/talk/bits'
import { HourBars, LineChart, WeekGrid } from '../components/watch/charts'
import { Stat } from '../components/watch/ui'
import { LinesSkeleton } from '../components/Skeleton'
import { useReorderGlide } from '../lib/reorder'
import { pct, secs, useSummary } from '../lib/watch/data'
import { percentile } from '../lib/watch/model'
import { SITES } from '../lib/siteList'
import { scrollToSection } from '../lib/route'
import { scrollPageTo } from '../lib/smooth'
import { openReport } from '../lib/report'
import { setActivityOpen } from '../lib/github/activity'
import { playCurtainDemo } from '../lib/curtain'
import { motionPref, reduced } from '../lib/motionPref'
import type { Reaction } from '../lib/talk'

/**
 * One frame per animation on the site: where it's used, what it does, and the
 * real thing to try. "Replay" builds the demo again, so it plays as if it had
 * just come into view; only where it has an entrance to replay (`replay`),
 * the others play from their own buttons or the pointer.
 */
function Stage({ id, title, where, children, actions, replay = true }: { id?: string; title: string; where: string; children: ReactNode; actions?: ReactNode; replay?: boolean }) {
  const [n, setN] = useState(0)
  return (
    <div id={id} data-reveal className="scroll-mt-24 overflow-hidden rounded-2xl border border-line bg-surface shadow-card">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line bg-bg2/50 px-5 py-4">
        <div className="min-w-0 max-w-[62ch]">
          <h2 className="t-title text-ink">{title}</h2>
          <p className="t-small mt-1 text-muted">{where}</p>
        </div>
        {(actions || replay) && (
          <div className="flex shrink-0 flex-wrap gap-2">
            {actions}
            {replay && (
              <button type="button" onClick={() => setN((x) => x + 1)} className="btn-secondary px-3 py-1.5">
                ↻ Replay
              </button>
            )}
          </div>
        )}
      </div>
      <div key={n}>{children}</div>
    </div>
  )
}

const pad = 'p-5 md:p-6'

// ── the menu ────────────────────────────────────────────────────────────────

const LINKS = ['Deploy', 'Templates', 'Showcase', 'My sites', 'Docs']

function DemoNav() {
  const [on, setOn] = useState('Showcase')
  const nav = useRef<HTMLElement>(null)
  const pill = useRef<HTMLSpanElement>(null)
  useGlide(nav, pill, on)
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])
  useEffect(() => () => timers.current.forEach(clearTimeout), [])
  const tour = () => {
    timers.current.forEach(clearTimeout)
    timers.current = LINKS.map((l, i) => setTimeout(() => setOn(l), i * 950))
  }
  return (
    <div className={`${pad} flex flex-col items-center gap-5`}>
      <div className="max-w-full overflow-x-auto">
        <nav ref={nav} aria-label="Menu demo" className="relative isolate flex w-max items-center gap-0.5 whitespace-nowrap rounded-full border border-line bg-bg2/70 p-1">
          <span ref={pill} aria-hidden className="pointer-events-none absolute bottom-1 left-0 top-1 -z-20 rounded-full border border-line bg-surface opacity-0 shadow-card" />
          {LINKS.map((l) => (
            <button key={l} type="button" data-on={on === l} aria-pressed={on === l} onClick={() => setOn(l)} {...hoverProps} className={linkClass(on === l)}>
              <Hover />
              {l}
            </button>
          ))}
        </nav>
      </div>
      <p className="t-small text-center text-muted">
        Point at a link: a soft circle grows from where the pointer comes in. Click one: the highlight stretches toward it, then snaps in.{' '}
        <button type="button" onClick={tour} className="font-medium text-accent underline underline-offset-4">
          Play through all five
        </button>
      </p>
    </div>
  )
}

// ── the Showcase's reordering ───────────────────────────────────────────────

const CARDS = SITES.filter((s) => s.img).slice(0, 6)
type Order = 'start' | 'az' | 'za' | 'mix'

function DemoReorder() {
  const [order, setOrder] = useState<Order>('start')
  const [mix, setMix] = useState(1)
  const list = useMemo(() => {
    const l = [...CARDS]
    if (order === 'az') l.sort((a, b) => a.title.localeCompare(b.title))
    if (order === 'za') l.sort((a, b) => b.title.localeCompare(a.title))
    if (order === 'mix') {
      const h = (s: string) => [...s].reduce((x, c) => (x * 31 + c.charCodeAt(0) * mix) % 1009, 7)
      l.sort((a, b) => h(a.title) - h(b.title))
    }
    return l
  }, [order, mix])
  const grid = useRef<HTMLDivElement>(null)
  useReorderGlide(grid, list.map((s) => s.title).join('|'))
  const btn = (label: string, o: Order, extra?: () => void) => (
    <button
      type="button"
      onClick={() => {
        extra?.()
        setOrder(o)
      }}
      className={`t-button rounded-full border px-3 py-1 transition-colors ${order === o ? 'border-ink/30 bg-bg2 text-ink' : 'border-line text-muted hover:text-ink'}`}
    >
      {label}
    </button>
  )
  return (
    <div className={pad}>
      <div className="flex flex-wrap gap-2">
        {btn('As listed', 'start')}
        {btn('A–Z', 'az')}
        {btn('Z–A', 'za')}
        {btn('Shuffle', 'mix', () => setMix((m) => m + 1))}
      </div>
      <div ref={grid} className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
        {list.map((s) => (
          <article key={s.title} className="lift overflow-hidden rounded-xl border border-line bg-surface shadow-card">
            <img src={s.img} alt="" loading="lazy" className="aspect-[16/10] w-full border-b border-line object-cover object-top" />
            <p className="t-small px-3 py-2 text-ink">{s.title}</p>
          </article>
        ))}
      </div>
    </div>
  )
}

// ── numbers and charts (live data from the probe) ───────────────────────────

function DemoProof() {
  const { data } = useSummary()
  const [week, setWeek] = useState(false)
  if (!data) return <div className={pad}><LinesSkeleton label="Loading the probe’s numbers" lines={4} /></div>
  const s = data.summary
  const up = s.sites.filter((x) => x.last?.up).length
  const up24 = s.sites.filter((x) => x.up24 != null)
  const avg = up24.length ? up24.reduce((a, x) => a + x.up24!, 0) / up24.length : null
  const ttfb = percentile(s.sites.map((x) => x.ttfb50).filter((v): v is number => v != null), 50)
  const checks = s.runsPerHour.reduce((a, b) => a + b, 0)
  const line = s.hours.map((_, i) => percentile(s.sites.map((x) => x.h[i]?.[2]).filter((v): v is number => v != null), 50))
  const rows = s.sites.slice(0, 3)
  return (
    <div className={pad}>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(max(9.5rem,34%),1fr))] gap-3 lg:grid-cols-4">
        <Stat label="Up right now" value={`${up} / ${s.sites.length}`} />
        <Stat label="Average uptime, 24 h" value={pct(avg)} />
        <Stat label="Typical response" value={secs(ttfb)} />
        <Stat label="Probe runs this week" value={checks.toLocaleString('en-US')} />
      </div>
      <div className="mt-6 grid gap-3">
        {rows.map((x) => (
          <div key={x.url} className="grid items-center gap-x-4 gap-y-1 sm:grid-cols-[160px_minmax(0,1fr)]">
            <span className="t-small truncate text-ink">{x.name}</span>
            <HourBars hours={s.hours} h={x.h} count={24} height={22} compact />
          </div>
        ))}
      </div>
      <div data-reveal className="mt-6 rounded-xl border border-line p-4">
        <LineChart hours={s.hours} values={line} label="Median time to first byte across all sites, per hour, last 7 days" />
      </div>
      <button type="button" onClick={() => setWeek((w) => !w)} aria-expanded={week} className="btn-secondary mt-5 px-4 py-2">
        {week ? 'Close' : 'Open'} {rows[0]?.name}’s week
      </button>
      <Collapse open={week}>
        <div className="mt-4 rounded-xl border border-line p-4 md:p-5">
          <WeekGrid hours={s.hours} h={rows[0]?.h ?? []} />
        </div>
      </Collapse>
    </div>
  )
}

// ── reactions ───────────────────────────────────────────────────────────────

function DemoReactions() {
  const [n, setN] = useState(3)
  const list: Reaction[] = [
    { emoji: '🎉', by: Array.from({ length: n }, (_, i) => `p${i}`), mine: false },
    { emoji: '🔥', by: ['a', 'b'], mine: true },
  ]
  return (
    <div className={`${pad} flex flex-wrap items-center gap-3`}>
      <ReactionChips size="lg" list={list} names={(b) => b} onToggle={(e) => e === '🎉' && setN((x) => x + 1)} />
      <button type="button" onClick={() => setN((x) => x + 1)} className="btn-secondary px-3 py-1.5">
        +1 🎉
      </button>
      <button type="button" onClick={() => setN((x) => Math.max(0, x - 1))} className="btn-secondary px-3 py-1.5">
        −1 🎉
      </button>
    </div>
  )
}

// ── the page ────────────────────────────────────────────────────────────────

export function Motion() {
  const [nudge, setNudge] = useState(0)
  // With animations off the curtain can't play: the stage says why from the
  // start (choosing in the footer reloads the page, so this is read once), and
  // says it again, for screen readers, when the button is pressed anyway
  const off = reduced()
  const why = motionPref() === 'off' ? 'Animations are off in this browser — choose On in the footer to see it.' : 'Your system asks for less motion, so this stays still — choose On in the footer to see it.'
  const [said, setSaid] = useState(0)
  const playCurtain = () => {
    if (off) setSaid((n) => n + 1)
    else void playCurtainDemo()
  }
  return (
    <section className="px-5 pb-20 pt-10 md:px-8 md:pb-24 md:pt-14">
      <div className="mx-auto max-w-shell">
        <span className="eyebrow">Motion</span>
        <h1 className="page-title">Every animation on Shipyard</h1>
        <p className="page-lead">
          All of the site’s motion in one place, each piece as it runs on its own page. Everything plays once, when it first comes into view; press Replay, or a
          piece’s own button, to see it again. Short and calm: things rise into place and settle, and nothing ever waits on an animation to be clicked.
        </p>
        <div className="mt-6">
          <MotionStatus />
        </div>

        <div className="mt-10 grid gap-6">
          <Stage title="Menu" where="The menu at the top of every page (desktop). On Docs pages the highlight sits on Docs." replay={false}>
            <DemoNav />
          </Stage>

          <Stage
            title="Page change"
            where="Every move to another page: violet columns rise from below one after another, the new page loads underneath (its name shows if that takes a moment), then the columns carry on upward and the new page settles in. Not for a #section on the same page, not for browser Back on touch screens, never with reduced motion."
            replay={false}
            actions={
              <button type="button" onClick={playCurtain} className="btn-primary px-4 py-1.5">
                Play the curtain
              </button>
            }
          >
            <div aria-live="polite" className={`${pad} t-small text-muted`}>
              {off ? <span key={said}>{why}</span> : 'Press “Play the curtain”, or just go to another page from the menu.'}
            </div>
          </Stage>

          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_420px]">
            <Stage
              title="Logo"
              where="Top left on every page. Point at it: the two halves part and spring back. Each page change gives the lower half a small push."
              replay={false}
              actions={
                <button type="button" onClick={() => setNudge((n) => n + 1)} className="btn-secondary px-3 py-1.5">
                  Change page
                </button>
              }
            >
              <div className="grid place-items-center py-12">
                <span style={{ zoom: 2.6 }}>
                  <Logo pulse={nudge} />
                </span>
              </div>
            </Stage>
            <Stage title="Phone menu" where="On a phone or a narrow window. Tap ☰ in the phone below: the menu opens as a circle from the button, and ☰ turns into ✕.">
              <div className="grid place-items-center bg-bg2/40 py-6">
                <iframe src="/" title="Shipyard at phone size" loading="lazy" className="h-[620px] w-[340px] rounded-[28px] border-[6px] border-ink/80 bg-bg shadow-pop" />
              </div>
            </Stage>
          </div>

          <Stage title="Page titles and intros" where="Every page: the title rises from behind its line, the label and the intro follow.">
            <div className={pad}>
              <span className="eyebrow">Showcase</span>
              <h2 className="page-title">See what’s live. Tell them what you think.</h2>
              <p className="page-lead">Every ms.computer site here has its own page: try the site, react, and talk with whoever’s there.</p>
            </div>
          </Stage>

          <Stage title="Home headline" where="The home page: the headline rises word by word, its second line sweeps its colours, then the rest settles in.">
            <div className="relative overflow-hidden">
              <Hero busy={false} titleAs="h2" />
            </div>
          </Stage>

          <Stage id="motion-cards" title="Cards" where="Home, Showcase, My sites and more: cards rise as they come into view. On the home page, point at one: it tilts toward the pointer under a soft light, and its icon draws itself in.">
            <Features />
          </Stage>

          <Stage title="Pictures" where="The home page’s showcase strip: pictures settle from a slight zoom as they appear.">
            <Gallery />
          </Stage>

          <Stage title="Showcase order" where="The Showcase: searching, sorting or new data moves cards to their new places in one glide, instead of jumping.">
            <DemoReorder />
          </Stage>

          <Stage title="Numbers and charts" where="Why ms.computer and each site’s page, with the probe’s live data: numbers count up, hour bars grow left to right, the speed line draws itself, and a site’s week fills in as a wave.">
            <DemoProof />
          </Stage>

          <Stage title="Opening and closing" where="The FAQ, a site’s week on Why ms.computer, the share form’s picture: panels open to their own height and close back.">
            <Faq />
          </Stage>

          <div className="grid gap-6 lg:grid-cols-2">
            <Stage title="Reactions" where="A site’s page and its chat: the emoji pops when its count changes." replay={false}>
              <DemoReactions />
            </Stage>
            <Stage title="Buttons" where="Every main (violet) button: it leans a little toward the pointer, and squishes when pressed." replay={false}>
              <div className={`${pad} flex flex-wrap items-center gap-3`}>
                <button type="button" className="btn-primary t-button-lg px-5 py-2.5">
                  Point at me
                </button>
                <button type="button" className="btn-primary t-button-lg px-5 py-2.5">
                  Press me
                </button>
              </div>
            </Stage>
          </div>

          <Stage
            title="Footer wordmark"
            where="The bottom of every page: the platform’s name fills the footer’s width at any size; its letters rise out of the footer’s edge when it comes into view, it lifts the last bit as the page bottoms out, and a letter you point at lifts and turns violet."
            replay={false}
          >
            <div className={`${pad} t-small text-muted`}>
              Scroll to the bottom of this page to see it.{' '}
              <button type="button" onClick={() => scrollPageTo(document.documentElement.scrollHeight)} className="font-medium text-accentText underline underline-offset-4">
                Glide to the footer
              </button>
            </div>
          </Stage>

          <div className="grid gap-6 lg:grid-cols-2">
            <Stage title="Dialogs and drawers" where="Report a problem, the name picker in a site’s chat, the token activity drawer: they arrive instead of appearing." replay={false}>
              <div className={`${pad} flex flex-wrap gap-3`}>
                <button type="button" onClick={() => openReport()} className="btn-secondary px-4 py-2">
                  Open a dialog
                </button>
                <button type="button" onClick={() => setActivityOpen(true)} className="btn-secondary px-4 py-2">
                  Open the drawer
                </button>
              </div>
            </Stage>
            <Stage title="Scrolling" where="Everywhere on a computer: the mouse wheel glides, and jumps to a section or to the top ease there. Phones keep their own scrolling." replay={false}>
              <div className={`${pad} flex flex-wrap gap-3`}>
                <button type="button" onClick={() => scrollPageTo(0)} className="btn-secondary px-4 py-2">
                  Glide to the top
                </button>
                <button type="button" onClick={() => scrollToSection('motion-cards', true)} className="btn-secondary px-4 py-2">
                  Glide to the cards
                </button>
              </div>
            </Stage>
          </div>
        </div>
      </div>
    </section>
  )
}
