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
import { setActivityOpen } from './github/activity'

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
/** Bumped when the page comes back from the back-forward cache: a curtain under way when it was put away stops there. */
let gen = 0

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

// scrolling waits while the screen is covered. The wheel and touch are
// stopped on their way in, before anything else sees them: smooth scrolling
// (Lenis) listens on the window too, and doesn't check for a cancelled event.
const stop = (e: Event) => {
  e.preventDefault()
  e.stopImmediatePropagation()
}
const first: AddEventListenerOptions = { passive: false, capture: true }
const keys = new Set([' ', 'PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'Home', 'End'])
const stopKeys = (e: KeyboardEvent) => keys.has(e.key) && e.preventDefault()
function lockScroll(on: boolean) {
  const f = on ? window.addEventListener : window.removeEventListener
  f('wheel', stop, first)
  f('touchmove', stop, first)
  f('keydown', stopKeys as EventListener)
}

let labelTimer: ReturnType<typeof setTimeout> | undefined
let labelUp = false
/** The name of the page the curtain is going to. */
let labelText = ''
// The label for screen readers: the curtain is hidden from them, and the page
// under it is inert, so a polite status outside the app says it instead.
let status: HTMLElement | null = null
const say = (text: string) => void (status && (status.textContent = text))
function showLabel() {
  if (!box || !labelText) return
  labelUp = true
  const name = box.querySelector<HTMLElement>('.curtain-name')
  const bar = box.querySelector<HTMLElement>('.curtain-bar')
  if (!name || !bar) return
  name.textContent = labelText
  say(`Loading ${labelText}…`)
  gsap.fromTo(name, { y: 0, yPercent: 110 }, { yPercent: 0, duration: 0.6, ease: 'expo.out', overwrite: true })
  gsap.to(bar, { opacity: 1, duration: 0.3, delay: 0.25, overwrite: true })
}
/** A later Back, Forward or click took the curtain somewhere else: its name follows. */
function relabel(text: string) {
  labelText = text
  const name = box?.querySelector<HTMLElement>('.curtain-name')
  if (!labelUp || !name) return
  name.textContent = text
  say(`Loading ${text}…`)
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

/** The page under the columns, and the footer below it: they drift together. */
const page = () => [document.getElementById('main'), document.getElementById('footer')].filter((el): el is HTMLElement => el !== null)

/** Columns up from below, left to right; the page underneath drifts up a little. */
function cover(text: string): Promise<void> {
  build()
  if (!box) return Promise.resolve()
  phase = 'covering'
  popped = false
  labelText = text
  holdReveals()
  stopGlide()
  lockScroll(true)
  const root = document.getElementById('root')
  if (root) root.inert = true
  // what's open over the page goes with it (the new page's title takes the focus)
  for (const d of document.querySelectorAll('dialog[open]')) (d as HTMLDialogElement).close()
  setActivityOpen(false)
  tl?.kill()
  // columns left above by the last reveal start again from below
  for (const c of cols) if ((gsap.getProperty(c, 'yPercent') as number) <= -99.5) gsap.set(c, { yPercent: 100 })
  box.dataset.state = 'covering'
  const m = page()
  tl = gsap.timeline()
  tl.to(cols, { yPercent: 0, duration: 0.42, ease: 'power2.out', stagger: { each: 0.09 } })
  if (m.length) tl.to(m, { y: -48, duration: 0.78, ease: 'power2.in' }, 0)
  const g = gen
  const done = done$(tl).then(() => {
    if (g !== gen) return
    phase = 'covered'
    if (box) box.dataset.state = 'covered'
    // the next page is taking a moment: say where we're going
    labelTimer = setTimeout(showLabel, 200)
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
  say('')
  const root = document.getElementById('root')
  if (root) root.inert = false
  lockScroll(false)
  // focus: what the click asked for, else the new page's title
  const then = afterNav
  afterNav = null
  if (then) then()
  else focusTitle()
  releaseReveals(0.25)
  const m = page()
  tl?.kill()
  tl = gsap.timeline()
  tl.to(cols, { yPercent: -100, duration: 0.55, ease: 'power3.inOut', stagger: { each: 0.07 } })
  if (m.length) tl.fromTo(m, { y: 72 }, { y: 0, duration: 1.0, ease: 'expo.out', clearProps: 'transform' }, 0.08)
  return done$(tl).then(() => {
    phase = 'idle'
    if (box) box.dataset.state = 'idle'
    gsap.set(cols, { yPercent: 100 })
    const next = latest
    latest = null
    if (next) void go(next.href, next)
  })
}

/**
 * Resolves when the router has rendered its next page: wherever that is (a
 * second Back while covered wins) and however its address is written (the
 * router decodes "%C3%BC", the browser's address keeps it).
 */
function resolved(): Promise<void> {
  return new Promise((done) => {
    const off = router?.subscribe('onResolved', () => {
      off?.()
      done()
    })
    if (!off) done()
  })
}

/**
 * Moves focus to the new page's title, so the keyboard and screen readers
 * start there; or, when the address names a section (/#faq), to that
 * section's heading, where the page scrolls to. A title that comes with the
 * page's data (/proof) gets it when it arrives, unless the visitor has moved
 * on meanwhile. Never behind a dialog.
 */
function focusTitle() {
  const m = document.getElementById('main')
  if (!m) return
  const put = () => {
    const el = section() ?? m.querySelector<HTMLElement>('h1')
    if (!el) return false
    if (document.querySelector('dialog[open], [aria-modal="true"]')) return true
    // focusable from here, but not a tab stop (a link or a field already is)
    if (el.tabIndex < 0 && !el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1')
    el.focus({ preventScroll: true })
    return true
  }
  if (put()) return
  // moved on: another page, or the focus put somewhere new (a footer link
  // that was pressed stays on screen, and keeps the focus until then)
  const path = window.location.pathname
  const left = document.activeElement
  const moved = () => {
    const a = document.activeElement
    return window.location.pathname !== path || (a !== null && a !== document.body && a !== left)
  }
  const wait = new MutationObserver(() => (moved() || put()) && end())
  const end = () => {
    wait.disconnect()
    clearTimeout(timer)
  }
  const timer = setTimeout(end, 10_000)
  wait.observe(m, { childList: true, subtree: true })
}

/** The section the address names ("/#faq"): its heading, else the section itself. */
function section(): HTMLElement | null {
  let id = ''
  try {
    id = decodeURIComponent(window.location.hash.slice(1))
  } catch {
    return null
  }
  const el = id ? document.getElementById(id) : null
  return el && (el.querySelector<HTMLElement>('h1, h2, h3') ?? el)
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
  const other = !samePage(window.location.pathname, url.pathname)
  if (reduced() || !other) {
    await router.navigate({ href: target, replace: opts.replace })
    // focus as after the curtain: what the click asked for, else another page's title
    const then = afterNav
    afterNav = null
    if (then) then()
    else if (other) focusTitle()
    return
  }
  // start fetching the page's code now, so it loads while the columns rise
  router.preloadRoute({ href: url.pathname } as never).catch(() => {})
  const g = gen
  await cover(label(url.pathname))
  if (g !== gen) return
  let ready: Promise<unknown>
  if (popped) ready = resolved()
  else {
    const to = latest ?? { href: target, ...opts }
    if (latest) relabel(label(to.href))
    latest = null
    ready = router.navigate({ href: to.href, replace: to.replace })
  }
  await hold(ready)
  if (g === gen) await reveal()
}

/** The in-app "← Back" link: the curtain, then back (on touch screens too). */
export async function goBack() {
  // no curtain: the browser's own Back, which moves focus to the page's title (startCurtain)
  if (!router || phase !== 'idle' || reduced()) return void window.history.back()
  const to = previousPage()?.path ?? '/'
  const g = gen
  await cover(label(to))
  if (g !== gen) return
  const ready = resolved()
  popped = true
  window.history.back()
  await hold(ready)
  if (g === gen) await reveal()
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

/**
 * Back from the back-forward cache: the page as it is, no curtain. A curtain
 * under way when the page was put away stops there; anything still waiting
 * on its columns carries on and sees that it's stale.
 */
function reset() {
  gen++
  tl?.progress(1)
  tl?.kill()
  phase = 'idle'
  latest = null
  popped = false
  afterNav = null
  clearTimeout(labelTimer)
  labelUp = false
  say('')
  lockScroll(false)
  const root = document.getElementById('root')
  if (root) root.inert = false
  releaseReveals(0)
  const m = page()
  if (m.length) gsap.set(m, { clearProps: 'transform' })
  if (box) {
    box.dataset.state = 'idle'
    gsap.set(box.querySelector('.curtain-name'), { yPercent: 110, overwrite: true })
    gsap.set(box.querySelector('.curtain-bar'), { opacity: 0, overwrite: true })
  }
  if (cols.length) gsap.set(cols, { yPercent: 100 })
}

/** Wires the curtain to the router: browser back/forward, and a page restored from the back-forward cache. */
export function startCurtain(r: Router) {
  router = r
  status = document.createElement('div')
  status.className = 'sr-only'
  status.setAttribute('role', 'status')
  document.body.append(status)
  r.history.block({
    enableBeforeUnload: false,
    blockerFn: async ({ currentLocation, nextLocation, action }) => {
      // clicks and code go through go(), which has already covered
      if (action === 'PUSH' || action === 'REPLACE') return false
      // Back or Forward pressed while covering: that wins, under the same cover
      if (phase === 'covering' || phase === 'covered') {
        popped = true
        relabel(label(nextLocation.pathname))
        await covering
        return false
      }
      const other = !samePage(currentLocation.pathname, nextLocation.pathname)
      if (phase !== 'idle' || reduced() || !finePointer() || !other) {
        // no curtain (reduced motion, a touch screen, a Back during the
        // reveal): focus still moves to the page's title, once it's in
        if (other) void resolved().then(focusTitle)
        return false
      }
      const g = gen
      await cover(label(nextLocation.pathname))
      if (g === gen) void hold(resolved()).then(() => (g === gen ? reveal() : undefined))
      return false
    },
  })
  window.addEventListener('pageshow', (e) => e.persisted && reset())
  // the column count follows the window, but only between curtains
  window.addEventListener('resize', () => phase === 'idle' && build(), { passive: true })
}
