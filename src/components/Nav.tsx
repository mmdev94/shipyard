import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent as RMouseEvent, type PointerEvent as RPointerEvent } from 'react'
import { gsap, reduced } from '../lib/motion'
import { Logo } from './Logo'
import { SessionChip } from './Connect'
import { useSession } from '../lib/github/client.ts'
import { setActivityOpen } from '../lib/github/activity.ts'
import { useRoute, type Route } from '../lib/route'
import { focusAfterNavigation } from '../lib/curtain'

type Page = Route['page']

/** The four things people come for. */
const MAIN: { label: string; href: string; pages: Page[] }[] = [
  { label: 'Deploy', href: '/', pages: ['home', 'deploy'] },
  { label: 'Templates', href: '/new', pages: ['new'] },
  { label: 'Showcase', href: '/showcase', pages: ['showcase', 'site'] },
  { label: 'My sites', href: '/sites', pages: ['sites', 'track'] },
]

/** Everything you read rather than use. */
const DOCS: { label: string; note: string; href: string; pages: Page[] }[] = [
  { label: 'What runs on ms.computer', note: 'The rules Shipyard checks, with fixes', href: '/rules', pages: ['rules'] },
  { label: 'Storage', note: 'Keep an app’s data with no database', href: '/storage', pages: ['store'] },
  { label: 'Why ms.computer', note: 'Uptime and speed, measured every 5 minutes', href: '/proof', pages: ['proof', 'proof-site', 'proof-how'] },
  { label: 'Move a site', note: 'From GitHub Pages, Netlify or Vercel', href: '/move', pages: ['move'] },
  { label: 'FAQ', note: 'Short answers', href: '/#faq', pages: [] },
]

export const linkClass = (on: boolean) =>
  `t-nav relative overflow-hidden rounded-full px-3.5 py-1.5 transition-colors ${on ? 'text-ink' : 'text-muted hover:text-ink'}`

/**
 * A soft circle that grows from where the pointer comes in, and shrinks toward
 * where it leaves. Put <Hover /> inside the link and these on the link.
 */
const hoverAt = (e: RPointerEvent<HTMLElement>, enter: boolean) => {
  if (e.pointerType === 'touch' || reduced()) return
  const el = e.currentTarget
  const dot = el.querySelector<HTMLElement>('[data-hover]')
  if (!dot) return
  const r = el.getBoundingClientRect()
  gsap.set(dot, { left: e.clientX - r.left, top: e.clientY - r.top })
  const cover = (Math.hypot(r.width, r.height) * 2) / 8
  // overwrite: a quick pass's leave must win over its enter, or the circle stays grown
  gsap.to(dot, enter ? { scale: cover, duration: 0.5, ease: 'power3.out', overwrite: true } : { scale: 0, duration: 0.4, ease: 'power3.in', overwrite: true })
}
export const hoverProps = { onPointerEnter: (e: RPointerEvent<HTMLElement>) => hoverAt(e, true), onPointerLeave: (e: RPointerEvent<HTMLElement>) => hoverAt(e, false) }
export function Hover() {
  return <span data-hover aria-hidden className="pointer-events-none absolute -z-10 -ml-1 -mt-1 h-2 w-2 scale-0 rounded-full bg-ink/[0.07]" />
}

/**
 * The highlight behind the current page's link. Moving to another page, it
 * stretches toward the new link, then snaps onto it.
 */
export function useGlide(nav: React.RefObject<HTMLElement | null>, pill: React.RefObject<HTMLElement | null>, page: unknown) {
  const at = useRef<{ x: number; w: number } | null>(null)
  const place = (animate: boolean) => {
    const box = nav.current
    const p = pill.current
    if (!box || !p) return
    const on = box.querySelector<HTMLElement>('[data-on="true"]')
    if (!on) {
      at.current = null
      gsap.to(p, { opacity: 0, scale: 0.92, duration: 0.25 })
      return
    }
    // measured on screen against the nav: the Docs button sits inside its menu's
    // own positioned wrapper, so its offsetLeft would be 0
    const nb = box.getBoundingClientRect()
    const ob = on.getBoundingClientRect()
    const next = { x: ob.left - nb.left - box.clientLeft, w: ob.width }
    const from = at.current
    at.current = next
    gsap.killTweensOf(p)
    if (!animate || !from || reduced()) {
      gsap.set(p, { x: next.x, width: next.w, opacity: 1, scale: 1 })
      return
    }
    const left = Math.min(from.x, next.x)
    const right = Math.max(from.x + from.w, next.x + next.w)
    gsap
      .timeline()
      .set(p, { opacity: 1, scale: 1 })
      .to(p, { x: left, width: right - left, duration: 0.22, ease: 'power2.in' })
      .to(p, { x: next.x, width: next.w, duration: 0.55, ease: 'expo.out' })
  }
  const first = useRef(true)
  useLayoutEffect(() => {
    place(!first.current)
    first.current = false
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page])
  useEffect(() => {
    const box = nav.current
    if (!box) return
    // fonts arriving or the window resizing move the links
    const ro = new ResizeObserver(() => place(false))
    ro.observe(box)
    return () => ro.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
}

function DocsMenu({ page, onPick }: { page: Page; onPick: (p: Page, e: RMouseEvent) => void }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const on = DOCS.some((d) => d.pages.includes(page))
  const menu = useRef<HTMLDivElement>(null)
  useEffect(() => setOpen(false), [page])
  // drops in, its entries following one after another
  useLayoutEffect(() => {
    if (!open || !menu.current || reduced()) return
    gsap.fromTo(menu.current, { opacity: 0, y: -8, scale: 0.97, xPercent: -50 }, { opacity: 1, y: 0, scale: 1, xPercent: -50, duration: 0.3, ease: 'power3.out' })
    gsap.fromTo(menu.current.children, { opacity: 0, y: 6 }, { opacity: 1, y: 0, duration: 0.35, stagger: 0.035, delay: 0.05, ease: 'power3.out' })
  }, [open])
  useEffect(() => {
    if (!open) return
    const away = (e: Event) => box.current && !box.current.contains(e.target as Node) && setOpen(false)
    // Escape closes it; the focus, if it was in the menu, goes back to "Docs"
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (box.current?.contains(document.activeElement)) box.current.querySelector('button')?.focus()
      setOpen(false)
    }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', key)
    }
  }, [open])
  return (
    // tabbing out of it closes it too
    <div ref={box} onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOpen(false)} className="relative">
      <button type="button" data-on={on} aria-expanded={open} aria-haspopup="true" onClick={() => setOpen((o) => !o)} {...hoverProps} className={`${linkClass(on || open)} inline-flex items-center gap-1`}>
        <Hover />
        Docs
        <svg viewBox="0 0 16 16" className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden>
          <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && (
        // focusable, but not a tab stop: a click on its edge keeps the focus in
        // here, so the blur above doesn't take that for leaving
        <div ref={menu} tabIndex={-1} style={{ transform: 'translateX(-50%)' }} className="absolute left-1/2 top-full z-50 mt-3 w-[330px] origin-top rounded-2xl border border-line bg-surface p-1.5 shadow-pop outline-none">
          {DOCS.map((d) => (
            <a key={d.href} href={d.href} onClick={(e) => (setOpen(false), d.pages[0] && onPick(d.pages[0], e))} className={`block rounded-xl px-3 py-2.5 transition-colors hover:bg-bg2 ${d.pages.includes(page) ? 'bg-bg2' : ''}`}>
              <span className="t-small block font-medium text-ink">{d.label}</span>
              <span className="t-fine block">{d.note}</span>
            </a>
          ))}
        </div>
      )}
    </div>
  )
}

/**
 * The phone menu opens as a circle growing from the menu button, its entries
 * rising one after another, and closes back into it. The ☰ turns into an ✕.
 */
function useMobileMenu(open: boolean) {
  const [shown, setShown] = useState(open)
  const sheet = useRef<HTMLElement>(null)
  const icon = useRef<SVGSVGElement>(null)
  const isOpen = useRef(open)
  isOpen.current = open
  useEffect(() => {
    if (open) setShown(true)
  }, [open])
  // the icon: each line turns around its own middle. The origins are set once;
  // passing them on every toggle makes GSAP re-map them through the lines'
  // current rotation, and the icon drifts a little further each time.
  const origins = useRef(false)
  useLayoutEffect(() => {
    const lines = icon.current?.querySelectorAll('path')
    if (!lines || lines.length < 3) return
    if (!origins.current) {
      origins.current = true
      gsap.set(lines[0], { svgOrigin: '10 6' })
      gsap.set(lines[1], { svgOrigin: '10 10' })
      gsap.set(lines[2], { svgOrigin: '10 14' })
    }
    const d = reduced() ? 0 : 0.35
    gsap.to(lines[0], { y: open ? 4 : 0, rotation: open ? 45 : 0, duration: d, ease: 'power3.inOut', overwrite: true })
    gsap.to(lines[1], { opacity: open ? 0 : 1, scaleX: open ? 0.2 : 1, duration: d * 0.7, overwrite: true })
    gsap.to(lines[2], { y: open ? -4 : 0, rotation: open ? -45 : 0, duration: d, ease: 'power3.inOut', overwrite: true })
  }, [open])
  // the sheet
  useLayoutEffect(() => {
    const el = sheet.current
    if (!el) return
    // a toggle mid-animation takes over: no stale close may unmount the menu later
    const entries = el.querySelectorAll('a, p, button')
    gsap.killTweensOf(el)
    gsap.killTweensOf(entries)
    const btn = document.querySelector<HTMLElement>('[aria-controls="mobile-menu"]')
    const r = el.getBoundingClientRect()
    const b = btn?.getBoundingClientRect()
    const x = b ? b.left + b.width / 2 - r.left : r.width - 24
    const y = b ? b.top + b.height / 2 - r.top : -24
    const closed = `circle(0px at ${x}px ${y}px)`
    const full = `circle(${Math.hypot(r.width, r.height) * 1.1}px at ${x}px ${y}px)`
    if (reduced()) {
      gsap.set([el, ...entries], { clearProps: 'clipPath,opacity,transform' })
      if (!open) setShown(false)
      return
    }
    // from wherever the circle is now (mid-way when toggled again quickly)
    const now = el.style.clipPath
    if (open) {
      gsap.fromTo(el, { clipPath: now || closed }, { clipPath: full, duration: 0.5, ease: 'power2.out', clearProps: 'clipPath' })
      gsap.fromTo(entries, { opacity: 0, y: 12 }, { opacity: 1, y: 0, duration: 0.4, stagger: 0.025, delay: 0.06, ease: 'power3.out', clearProps: 'opacity,transform' })
    } else {
      gsap.fromTo(el, { clipPath: now || full }, { clipPath: closed, duration: 0.35, ease: 'power3.in', onComplete: () => void (!isOpen.current && setShown(false)) })
    }
  }, [open, shown])
  return { shown, sheet, icon }
}

export function Nav() {
  const session = useSession()
  const { page: at } = useRoute()
  // the page a click is taking us to: the highlight moves at once, so it glides
  // while the page-change curtain rises instead of unseen beneath it
  const [going, setGoing] = useState<Page | null>(null)
  useEffect(() => setGoing(null), [at])
  useEffect(() => {
    if (!going) return
    const t = setTimeout(() => setGoing(null), 6000)
    return () => clearTimeout(t)
  }, [going])
  const pick = (p: Page, e: RMouseEvent) => {
    if (e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) setGoing(p)
  }
  const page = going ?? at
  const [open, setOpen] = useState(false)
  useEffect(() => setOpen(false), [page])
  const nav = useRef<HTMLElement>(null)
  const pill = useRef<HTMLSpanElement>(null)
  useGlide(nav, pill, page)
  const mobile = useMobileMenu(open)
  // the phone menu lies over the page: a tap outside it lands on a clear layer
  // under it (below), which closes it; Escape closes it too, giving the focus
  // back to the menu button if it was inside the menu
  const header = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!open) return
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (mobile.sheet.current?.contains(document.activeElement)) document.querySelector<HTMLElement>('[aria-controls="mobile-menu"]')?.focus()
      setOpen(false)
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  return (
    <header ref={header} className="sticky top-0 z-40 w-full border-b border-line/70 bg-bg/75 backdrop-blur-xl backdrop-saturate-150">
      <div className="mx-auto flex h-16 max-w-frame items-center gap-4 whitespace-nowrap px-4 sm:px-6 md:px-8 lg:grid lg:grid-cols-[1fr_auto_1fr]">
        <a href="/" aria-label="Shipyard home" className="shrink-0 justify-self-start">
          <Logo pulse={page} />
        </a>
        <nav ref={nav} aria-label="Main" className="relative isolate hidden items-center gap-0.5 rounded-full border border-line bg-bg2/70 p-1 lg:flex">
          <span ref={pill} aria-hidden className="pointer-events-none absolute bottom-1 left-0 top-1 -z-20 rounded-full border border-line bg-surface opacity-0 shadow-card" />
          {MAIN.map((l) => {
            const on = l.pages.includes(page)
            return (
              <a key={l.href} href={l.href} data-on={on} aria-current={l.pages.includes(at) ? 'page' : undefined} onClick={(e) => pick(l.pages[0], e)} {...hoverProps} className={linkClass(on)}>
                <Hover />
                {l.label}
              </a>
            )
          })}
          <DocsMenu page={page} onPick={pick} />
        </nav>
        <span className="ml-auto flex shrink-0 items-center gap-3 justify-self-end">
          <SessionChip />
          {page !== 'home' && (
            <a
              href="/"
              onClick={() => focusAfterNavigation(() => document.getElementById('repo')?.focus())}
              className="btn-primary hidden px-4 py-2 sm:inline-flex"
            >
              Check a repo
            </a>
          )}
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            aria-controls="mobile-menu"
            aria-label={open ? 'Close the menu' : 'Open the menu'}
            className="grid h-9 w-9 place-items-center rounded-lg border border-line text-ink2 hover:bg-bg2 lg:hidden"
          >
            <svg ref={mobile.icon} viewBox="0 0 20 20" className="h-4 w-4 overflow-visible" aria-hidden>
              <path d="M3 6h14" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
              <path d="M3 10h14" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
              <path d="M3 14h14" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
            </svg>
          </button>
        </span>
      </div>
      {/* while the menu is up (opening and closing too), taps beside it land
          here and only close it, instead of pressing what's on the page below
          (or going into an embedded site). Absolute, not fixed: the header's
          backdrop blur makes it the containing block for fixed children. */}
      {mobile.shown && <div aria-hidden className="absolute inset-x-0 top-full h-[100dvh] lg:hidden" onClick={() => setOpen(false)} />}
      {mobile.shown && (
        <nav
          ref={mobile.sheet}
          id="mobile-menu"
          aria-label="Menu"
          // while it closes, Tab mustn't land in it (it is about to go)
          inert={!open}
          // over the page, not pushing it down: the circle opens over what's there
          className="absolute inset-x-0 top-full max-h-[calc(100dvh-64px)] overflow-y-auto border-b border-t border-line bg-bg px-4 pb-5 pt-3 shadow-pop sm:px-6 lg:hidden"
        >
          <div className="mx-auto grid max-w-shell gap-1">
            {MAIN.map((l) => (
              <a key={l.href} href={l.href} onClick={() => setOpen(false)} className={`t-title rounded-lg px-3 py-2.5 ${l.pages.includes(page) ? 'bg-bg2 text-ink' : 'text-ink2'}`}>
                {l.label}
              </a>
            ))}
            <p className="t-label mt-3 px-3">Docs</p>
            {DOCS.map((d) => (
              <a key={d.href} href={d.href} onClick={() => setOpen(false)} className={`rounded-lg px-3 py-2 ${d.pages.includes(page) ? 'bg-bg2' : ''}`}>
                <span className="t-small block font-medium text-ink2">{d.label}</span>
                <span className="t-fine block">{d.note}</span>
              </a>
            ))}
          </div>
          {session && (
            <div className="mx-auto mt-3 flex max-w-shell items-center gap-3 border-t border-line px-3 pt-3 md:hidden">
              <img src={session.viewer.avatar_url} alt="" className="h-7 w-7 shrink-0 rounded-full border border-line" />
              <span className="min-w-0 flex-1 truncate text-sm text-muted">
                Signed in as <strong className="text-ink2">{session.viewer.login}</strong>
              </span>
              <button
                type="button"
                onClick={() => {
                  setOpen(false)
                  setActivityOpen(true)
                }}
                className="t-label shrink-0 rounded-lg border border-line px-2.5 py-1.5 hover:text-ink"
              >
                Activity
              </button>
            </div>
          )}
        </nav>
      )}
    </header>
  )
}
