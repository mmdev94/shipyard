// The page-change curtain: violet columns rise from below, one after another,
// the new page loads underneath, then the columns carry on upward and the new
// page's titles rise as they clear. (After the "GSAP page transitions" made in
// Webflow, faster, and with the page's name if loading takes a moment.)
//
// Rules: another page gets the curtain; moving within a page doesn't (home and
// a check, a #section, a message on a site); browser back/forward gets it on a
// computer but not on touch screens (their swipe-back already animates); with
// reduced motion there's none at all. The old page takes no clicks while
// covered, scrolling waits, and focus moves to the new page's title.
import { gsap, holdReveals, releaseReveals, reduced } from './motion'
import { stopGlide } from './smooth'
import { backLabel, parseRoute, previousPage, samePage } from './route'

type Loc = { pathname: string }
type Router = {
  navigate: (o: { href: string; replace?: boolean }) => Promise<void>
  preloadRoute: (o: never) => Promise<unknown>
  subscribe: (event: 'onResolved', fn: (e: { toLocation: Loc }) => void) => () => void
  history: {
    block: (b: { blockerFn: (a: { currentLocation: Loc; nextLocation: Loc; action: string }) => Promise<boolean> | boolean; enableBeforeUnload?: boolean }) => () => void
  }
}

type Phase = 'idle' | 'covering' | 'covered' | 'revealing'
let phase: Phase = 'idle'
let router: Router | null = null
let box: HTMLDivElement | null = null
let cols: HTMLElement[] = []
let tl: gsap.core.Timeline | null = null
let covering: Promise<void> | null = null
/** a link clicked while covering: the latest one wins */
let latest: { href: string; replace?: boolean } | null = null
/** Back/Forward pressed while covering: the router goes there instead */
let popped = false
let afterNav: (() => void) | null = null

const finePointer = () => window.matchMedia('(hover: hover) and (pointer: fine)').matches
const label = (path: string) => {
  const r = parseRoute(path)
  return r.page === 'home' ? 'Shipyard' : backLabel(r)
}

/** Something to do once the next page change has finished (e.g. focus a field). */
export function focusAfterNavigation(fn: () => void) {
  afterNav = fn
}

function build() {
  const n = window.innerWidth >= 640 ? 5 : 4
  if (box && cols.length === n) return
  box?.remove()
  box = document.createElement('div')
  box.className = 'curtain'
  box.setAttribute('aria-hidden', 'true')
  box.dataset.state = 'idle'
  cols = Array.from({ length: n }, () => {
    const c = document.createElement('div')
    c.className = 'curtain-col'
    return c
  })
  const name = document.createElement('div')
  name.className = 'curtain-label'
  name.innerHTML = '<span class="curtain-mask"><span class="curtain-name"></span></span><span class="curtain-bar"><i></i></span>'
  box.append(...cols, name)
  document.body.append(box)
  gsap.set(cols, { yPercent: 100 })
  // GSAP owns these transforms from the start (a stylesheet translate would be read as fixed pixels)
  gsap.set(name.querySelector('.curtain-name'), { yPercent: 110 })
}

// scrolling waits while the screen is covered
const stop = (e: Event) => e.preventDefault()
const keys = new Set([' ', 'PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'Home', 'End'])
const stopKeys = (e: KeyboardEvent) => keys.has(e.key) && e.preventDefault()
function lockScroll(on: boolean) {
  const f = on ? window.addEventListener : window.removeEventListener
  f('wheel', stop, { passive: false } as AddEventListenerOptions)
  f('touchmove', stop, { passive: false } as AddEventListenerOptions)
  f('keydown', stopKeys as EventListener)
}

let labelTimer: ReturnType<typeof setTimeout> | undefined
let labelUp = false
function showLabel(text: string) {
  if (!box || !text) return
  labelUp = true
  const name = box.querySelector<HTMLElement>('.curtain-name')
  const bar = box.querySelector<HTMLElement>('.curtain-bar')
  if (!name || !bar) return
  name.textContent = text
  gsap.fromTo(name, { y: 0, yPercent: 110 }, { yPercent: 0, duration: 0.6, ease: 'expo.out', overwrite: true })
  gsap.to(bar, { opacity: 1, duration: 0.3, delay: 0.25, overwrite: true })
}
function hideLabel() {
  clearTimeout(labelTimer)
  if (!box) return Promise.resolve()
  const name = box.querySelector<HTMLElement>('.curtain-name')
  const bar = box.querySelector<HTMLElement>('.curtain-bar')
  if (!name || !bar || !labelUp) return Promise.resolve()
  labelUp = false
  gsap.to(bar, { opacity: 0, duration: 0.15, overwrite: true })
  return gsap.to(name, { yPercent: -110, duration: 0.32, ease: 'power2.in', overwrite: true }).then(() => void 0)
}

const main = () => document.getElementById('main')

/** Columns up from below, left to right; the page underneath drifts up a little. */
function cover(text: string): Promise<void> {
  build()
  if (!box) return Promise.resolve()
  phase = 'covering'
  popped = false
  holdReveals()
  stopGlide()
  lockScroll(true)
  const root = document.getElementById('root')
  if (root) root.inert = true
  for (const d of document.querySelectorAll('dialog[open]')) (d as HTMLDialogElement).close()
  tl?.kill()
  // columns left above by the last reveal start again from below
  for (const c of cols) if ((gsap.getProperty(c, 'yPercent') as number) <= -99.5) gsap.set(c, { yPercent: 100 })
  box.dataset.state = 'covering'
  const m = main()
  tl = gsap.timeline()
  tl.to(cols, { yPercent: 0, duration: 0.42, ease: 'power2.out', stagger: { each: 0.09 } })
  if (m) tl.to(m, { y: -48, duration: 0.78, ease: 'power2.in' }, 0)
  const done = done$(tl).then(() => {
    phase = 'covered'
    if (box) box.dataset.state = 'covered'
    // the next page is taking a moment: say where we're going
    labelTimer = setTimeout(() => showLabel(text), 200)
  })
  covering = done
  return done
}

/** A timeline's end, as a plain promise. */
const done$ = (t: gsap.core.Timeline) => new Promise<void>((resolve) => t.eventCallback('onComplete', () => resolve()))

/** Waits for the new page (but no more than 10 s), then for it to paint. */
async function hold(ready: Promise<unknown>) {
  await Promise.race([ready.catch(() => {}), new Promise((r) => setTimeout(r, 10_000))])
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  await hideLabel()
}

/** Columns carry on upward; the new page settles in from slightly below. */
function reveal(): Promise<void> {
  if (!box) return Promise.resolve()
  phase = 'revealing'
  box.dataset.state = 'revealing'
  const root = document.getElementById('root')
  if (root) root.inert = false
  lockScroll(false)
  // focus: what the click asked for, else the new page's title
  const then = afterNav
  afterNav = null
  if (then) then()
  else {
    const h1 = document.querySelector<HTMLElement>('#main h1')
    if (h1) {
      if (!h1.hasAttribute('tabindex')) h1.setAttribute('tabindex', '-1')
      h1.focus({ preventScroll: true })
    }
  }
  releaseReveals(0.25)
  const m = main()
  tl?.kill()
  tl = gsap.timeline()
  tl.to(cols, { yPercent: -100, duration: 0.55, ease: 'power3.inOut', stagger: { each: 0.07 } })
  if (m) tl.fromTo(m, { y: 72 }, { y: 0, duration: 1.0, ease: 'expo.out', clearProps: 'transform' }, 0.08)
  return done$(tl).then(() => {
    phase = 'idle'
    if (box) box.dataset.state = 'idle'
    gsap.set(cols, { yPercent: 100 })
    const next = latest
    latest = null
    if (next) void go(next.href, next)
  })
}

/** Resolves when the router has rendered the given path. */
function resolved(path: string): Promise<void> {
  return new Promise((done) => {
    const off = router?.subscribe('onResolved', (e) => {
      if (e.toLocation.pathname !== path) return
      off?.()
      done()
    })
    if (!off) done()
  })
}

/** Goes to an in-app path: with the curtain when it's another page. */
export async function go(href: string, opts: { replace?: boolean } = {}): Promise<void> {
  if (!router) return void window.location.assign(href)
  const url = new URL(href, window.location.origin)
  const target = url.pathname + url.search + url.hash
  // mid-curtain: the latest click wins (while covering it's where the curtain
  // goes; while revealing it gets a curtain of its own right after)
  if (phase !== 'idle') {
    latest = { href: target, ...opts }
    return
  }
  if (reduced() || samePage(window.location.pathname, url.pathname)) {
    await router.navigate({ href: target, replace: opts.replace })
    const then = afterNav
    afterNav = null
    then?.()
    return
  }
  // start fetching the page's code now, so it loads while the columns rise
  router.preloadRoute({ href: url.pathname } as never).catch(() => {})
  await cover(label(url.pathname))
  let ready: Promise<unknown>
  if (popped) ready = resolved(window.location.pathname)
  else {
    const to = latest ?? { href: target, ...opts }
    latest = null
    ready = router.navigate({ href: to.href, replace: to.replace })
  }
  await hold(ready)
  await reveal()
}

/** The in-app "← Back" link: the curtain, then back (on touch screens too). */
export async function goBack() {
  if (!router || reduced() || phase !== 'idle') return void window.history.back()
  await cover(label(previousPage()?.path ?? '/'))
  const ready = new Promise<void>((done) => {
    const off = router?.subscribe('onResolved', () => {
      off?.()
      done()
    })
  })
  popped = true
  window.history.back()
  await hold(ready)
  await reveal()
}

/**
 * Plays the curtain on the spot, for the /motion review page. Not with
 * reduced motion: the curtain is hidden then, so all it would do is freeze
 * the page for a moment and nudge it up and down.
 */
export async function playCurtainDemo() {
  if (phase !== 'idle' || reduced()) return
  build()
  // focus goes back where it was (the button), not to the page's title
  const was = document.activeElement instanceof HTMLElement ? document.activeElement : null
  const then = afterNav
  afterNav = () => was?.focus({ preventScroll: true })
  await cover('Shipyard')
  await new Promise((r) => setTimeout(r, 650))
  await hold(Promise.resolve())
  await reveal()
  afterNav = then
}

function reset() {
  tl?.kill()
  phase = 'idle'
  lockScroll(false)
  const root = document.getElementById('root')
  if (root) root.inert = false
  releaseReveals(0)
  if (box) box.dataset.state = 'idle'
  if (cols.length) gsap.set(cols, { yPercent: 100 })
}

/** Wires the curtain to the router: browser back/forward, and a page restored from the back-forward cache. */
export function startCurtain(r: Router) {
  router = r
  r.history.block({
    enableBeforeUnload: false,
    blockerFn: async ({ currentLocation, nextLocation, action }) => {
      // clicks and code go through go(), which has already covered
      if (action === 'PUSH' || action === 'REPLACE') return false
      // Back pressed while covering: that wins, under the same cover
      if (phase === 'covering' || phase === 'covered') {
        popped = true
        await covering
        return false
      }
      if (phase !== 'idle' || reduced() || !finePointer() || samePage(currentLocation.pathname, nextLocation.pathname)) return false
      await cover(label(nextLocation.pathname))
      void hold(resolved(nextLocation.pathname)).then(reveal)
      return false
    },
  })
  window.addEventListener('pageshow', (e) => e.persisted && reset())
  // the column count follows the window, but only between curtains
  window.addEventListener('resize', () => phase === 'idle' && build(), { passive: true })
}
