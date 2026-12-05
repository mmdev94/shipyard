import { gsap } from 'gsap'
import { useGSAP } from '@gsap/react'
import { motionPref, reduced } from './motionPref'

// Shipyard's motion, all in one place. Short and calm: 0.35–0.8 s, things
// rise into place and settle; only transform and opacity move, nothing waits
// on an animation to be clicked, and each thing animates once, when it first
// appears. Everything here is off for people who ask their system for less
// motion.

gsap.registerPlugin(useGSAP)
gsap.defaults({ ease: 'power3.out', duration: 0.6 })

export { gsap, useGSAP }

// keep still when chosen Off here, or when following a system that asks for less motion
export { reduced } from './motionPref'

/** A stagger that never takes longer than `max` seconds in all, however many things arrive. */
export const stagger = (n: number, each = 0.07, max = 0.5) => Math.min(each, n > 1 ? max / (n - 1) : each)

// ── reveals: anything new on a page rises into place as it comes into view ──
//
// Works from one place for every page: when React adds an element that
// matches, it's hidden before it's painted and plays once it's on screen.
// Pages mark extra things with data-reveal (="title", "text", "bars", "wave"
// or anything else for a block); a block that animates itself (the hero)
// sits under data-no-reveal. Inside a block, small parts can join in:
// data-pop (pops in), data-draw (an SVG path draws itself), data-settle (a
// picture settles from a slight zoom), data-count (numbers count up).

type Kind = 'title' | 'text' | 'item' | 'bars' | 'wave' | 'pop'
const KINDS: [string, Kind][] = [
  ['[data-reveal="bars"]', 'bars'],
  ['[data-reveal="wave"]', 'wave'],
  ['[data-reveal="pop"]', 'pop'],
  ['.t-display, .t-h1, .t-h2, .page-title, h2.font-display, [data-reveal="title"]', 'title'],
  ['.t-eyebrow, .eyebrow, .t-lead, .page-lead, .t-h2 + p, h2.font-display + p, [data-reveal="text"]', 'text'],
  ['[data-reveal], .lift, article, figure', 'item'],
]
const ALL = KINDS.map(([sel]) => sel).join(', ')
const kindOf = (el: Element): Kind => KINDS.find(([sel]) => el.matches(sel))?.[1] ?? 'item'

// Prepped elements carry data-prep until they play. Bars and wave cells are
// hidden by CSS keyed off it (index.css), not one inline style per bar, and
// print shows everything still waiting (index.css @media print).
function prep(el: HTMLElement, k: Kind) {
  el.setAttribute('data-prep', '')
  if (k === 'bars' || k === 'wave') return
  // Plain inline styles, not gsap.set: GSAP reads each element's computed
  // transform first, which forced a style recalculation per element (over
  // 100 ms on a slow phone for a page like /proof). GSAP parses these when
  // the element plays. No CSS transition either, it would fight the tween.
  // A title gets its mask only when it plays: a clipped box is a zero-height
  // line to the IntersectionObserver, which could then miss it.
  const s = el.style
  s.transition = 'none'
  s.opacity = '0'
  s.transform = k === 'pop' ? 'scale(0)' : `translateY(${k === 'title' ? 26 : k === 'text' ? 12 : 28}px)`
}

/** Shows a prepped element at once, as it is (reduced motion switched on). */
function show(el: HTMLElement) {
  gsap.killTweensOf(el)
  gsap.set(el, { clearProps: 'opacity,transform,clipPath,transition' })
  const parts = el.matches('[data-reveal="bars"]') ? [...el.children] : [...el.querySelectorAll('[data-cell]')]
  if (parts.length) gsap.set(parts, { clearProps: 'opacity,transform,transformOrigin' })
  el.removeAttribute('data-prep')
}

// an hour bar's rise: up from the baseline, a little past its height, and back
const rise = gsap.parseEase('back.out(1.6)')

function play(el: HTMLElement, k: Kind, delay: number) {
  const done = { clearProps: 'opacity,transform,clipPath,transition' }
  if (k === 'bars') {
    // Each bar rises and settles in 0.55 s, one after another, the last
    // starting 0.45 s after the first. One tween per row moves them all, not
    // one per bar (/proof has 23 rows of 24, which dropped frames on a slow
    // phone), with plain 2D scales: GSAP's per-bar tweens read each bar's
    // style first and gave it a layer of its own while it moved. Set the
    // start inline, then drop the CSS hide.
    const bars = [...el.children] as HTMLElement[]
    const each = bars.length > 1 ? 0.45 / (bars.length - 1) : 0
    const was: string[] = []
    const at = (t: number) =>
      bars.forEach((b, i) => {
        const s = `scaleY(${rise(Math.min(1, Math.max(0, (t - i * each) / 0.55)))})`
        // only the bars that moved: each write costs a style recalculation
        if (s !== was[i]) b.style.transform = was[i] = s
      })
    for (const b of bars) b.style.transformOrigin = '50% 100%'
    at(0)
    el.removeAttribute('data-prep')
    const tw = gsap.to(el, { duration: 0.45 + 0.55, ease: 'none', delay, onUpdate: () => at(tw.time()), onComplete: () => bars.forEach((b) => void (b.style.transform = b.style.transformOrigin = '')) })
    return
  }
  if (k === 'wave') {
    gsap.fromTo(el.querySelectorAll('[data-cell]'), { opacity: 0, scale: 0.4 }, { opacity: 1, scale: 1, duration: 0.45, ease: 'back.out(1.8)', delay, stagger: { amount: 0.6, grid: 'auto', from: 'start' }, clearProps: 'opacity,transform' })
    return void el.removeAttribute('data-prep')
  }
  el.removeAttribute('data-prep')
  if (k === 'pop') return void gsap.to(el, { scale: 1, opacity: 1, duration: 0.6, ease: 'back.out(2.2)', delay, ...done })
  if (k === 'title')
    return void gsap.fromTo(
      el,
      { clipPath: 'inset(0% 0% 100% 0%)' },
      { opacity: 1, y: 0, clipPath: 'inset(0% 0% -15% 0%)', duration: 0.8, ease: 'expo.out', delay, overwrite: true, ...done },
    )
  gsap.to(el, { opacity: 1, y: 0, duration: k === 'text' ? 0.6 : 0.7, delay, overwrite: true, ...done })
  if (el.matches('[data-count]')) countText(el, delay + 0.1)
  if (k !== 'item') return
  const parts = (sel: string) => [...el.querySelectorAll<HTMLElement>(sel)]
  const pops = parts('[data-pop]')
  if (pops.length) gsap.from(pops, { scale: 0, duration: 0.6, ease: 'back.out(2.2)', delay: delay + 0.2, stagger: 0.06, clearProps: 'transform' })
  for (const p of parts('[data-draw]')) draw(p as unknown as SVGGeometryElement, delay + 0.15)
  const settle = parts('[data-settle]')
  if (settle.length) gsap.fromTo(settle, { scale: 1.12, transition: 'none' }, { scale: 1, duration: 1.3, ease: 'expo.out', delay, clearProps: 'transform,transition' })
  for (const c of parts('[data-count]')) countText(c, delay + 0.1)
}

/** An SVG line drawing itself from its start. */
export function draw(path: SVGGeometryElement, delay = 0, duration = 0.9) {
  if (reduced() || typeof path.getTotalLength !== 'function') return
  const len = path.getTotalLength()
  if (!len) return
  gsap.fromTo(path, { strokeDasharray: len, strokeDashoffset: len }, { strokeDashoffset: 0, duration, delay, ease: 'power2.inOut', clearProps: 'strokeDasharray,strokeDashoffset' })
}

/**
 * Counts the numbers in an element's text up from zero ("97.8%", "22 / 22",
 * "~5 min"), changing the text nodes React made in place. If React changes a
 * number meanwhile, its value wins and counting stops.
 */
export function countText(el: HTMLElement, delay = 0, duration = 1.2) {
  if (reduced()) return
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  const nodes: Text[] = []
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (/\d/.test(n.nodeValue ?? '')) nodes.push(n as Text)
  for (const node of nodes) {
    const final = node.nodeValue ?? ''
    const m = /(-?\d[\d,]*)(\.\d+)?/.exec(final)
    if (!m) continue
    const target = Number((m[1] + (m[2] ?? '')).replace(/,/g, ''))
    if (!Number.isFinite(target) || target === 0) continue
    const decimals = m[2] ? m[2].length - 1 : 0
    const commas = m[1].includes(',')
    const fmt = (v: number) => {
      const t = decimals ? v.toFixed(decimals) : String(Math.round(v))
      const shown = commas ? Number(t).toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }) : t
      return final.slice(0, m.index) + shown + final.slice(m.index + m[0].length)
    }
    let last = fmt(0)
    node.nodeValue = last
    const o = { v: 0 }
    const tween = gsap.to(o, {
      v: target,
      duration,
      delay,
      ease: 'power2.out',
      onUpdate: () => {
        if (node.nodeValue !== last) return void tween.kill() // React wrote a new value
        last = fmt(o.v)
        node.nodeValue = last
      },
      onComplete: () => {
        if (node.nodeValue === last) node.nodeValue = final
      },
    })
  }
}

// everything the engine has taken in (prepped or noted), page by page
const seen = new WeakSet<Element>()

/** Whether the engine has finished with an element: taken in, risen, and left alone since. */
export const risen = (el: HTMLElement) => seen.has(el) && !el.hasAttribute('data-prep') && !el.style.opacity

// While a page-change curtain covers the screen, what comes into view waits
// here and plays when the curtain lifts (lib/curtain), so the new page's
// titles rise as the columns clear them instead of unseen beneath.
let held = false
let waiting: HTMLElement[] = []
let playNow: ((els: HTMLElement[], from: number) => void) | null = null
export function holdReveals() {
  held = true
}
export function releaseReveals(delay = 0) {
  held = false
  const els = waiting.filter((el) => el.isConnected)
  waiting = []
  if (els.length) playNow?.(els, delay)
  for (const f of afterHold.splice(0)) gsap.delayedCall(delay, f)
}
/** Runs now, or when the page-change curtain lifts if it's covering the screen. */
const afterHold: (() => void)[] = []
export const whenRevealsFree = (fn: () => void) => void (held ? afterHold.push(fn) : fn())

let started = false
export function startReveals() {
  if (started || typeof window === 'undefined' || reduced() || !('IntersectionObserver' in window)) return
  started = true

  const io = new IntersectionObserver(
    (entries) => {
      const shown = entries.filter((e) => e.isIntersecting).map((e) => e.target as HTMLElement)
      if (!shown.length) return
      for (const el of shown) io.unobserve(el)
      // reduced motion switched on since: just show them
      if (reduced()) return void shown.forEach(show)
      if (held) return void waiting.push(...shown)
      wave(shown, 0)
    },
    // as soon as any of it is on screen: a margin here left a card at the
    // bottom edge blank until the visitor scrolled
    { rootMargin: '0px' },
  )

  // in reading order, all in one short wave
  const wave = (els: HTMLElement[], from: number) => {
    const each = stagger(els.length)
    els.forEach((el, i) => play(el, kindOf(el), from + i * each))
  }
  playNow = wave

  const scan = () => {
    const fresh = [...document.querySelectorAll<HTMLElement>(`[data-motion] :is(${ALL})`)].filter(
      (el) => !seen.has(el) && !el.closest('[data-no-reveal], dialog, [role="dialog"]'),
    )
    // with reduced motion they're only noted, so turning it off again later
    // doesn't hide what the visitor is already reading
    const still = reduced()
    for (const el of fresh) {
      seen.add(el)
      if (still) continue
      prep(el, kindOf(el))
      io.observe(el)
    }
  }
  let raf = 0
  new MutationObserver(() => {
    cancelAnimationFrame(raf)
    raf = requestAnimationFrame(scan)
  }).observe(document.body, { childList: true, subtree: true })
  scan()
  // A waiting element that ends up above the screen without ever crossing it
  // (a list re-sorted while the visitor scrolled fast past it) never gets an
  // entry from the observer: show it as it is, so scrolling back up finds it
  // there instead of a blank. (Not while the curtain holds: those play when it lifts.)
  let catching = 0
  const catchUp = () => {
    catching = 0
    if (held) return
    for (const el of document.querySelectorAll<HTMLElement>('[data-motion] [data-prep]')) {
      if (el.getBoundingClientRect().bottom >= 0) continue
      io.unobserve(el)
      show(el)
    }
  }
  // at most five times a second: reading the boxes costs a style pass while other things move
  window.addEventListener('scroll', () => void (catching ||= window.setTimeout(catchUp, 200)), { passive: true })
  // someone turns on reduced motion while the site is open: show everything still waiting
  window.matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', (e) => {
    // (a choice made on this site wins over the system's)
    if (!e.matches || motionPref() !== 'system') return
    for (const el of document.querySelectorAll<HTMLElement>('[data-prep]')) {
      io.unobserve(el)
      show(el)
    }
  })
  startTilt()
  startEnters()
}

// ── dialogs and drawers arrive instead of appearing ─────────────────────────

function enter(el: HTMLElement) {
  if (reduced()) return
  const kind = el.dataset.enter ?? (el.tagName === 'DIALOG' ? 'modal' : '')
  if (kind === 'modal') return void gsap.fromTo(el, { opacity: 0, scale: 0.96, y: 10 }, { opacity: 1, scale: 1, y: 0, duration: 0.4, ease: 'power3.out', clearProps: 'opacity,transform' })
  const shade = el.firstElementChild as HTMLElement | null
  const panel = el.children[1] as HTMLElement | undefined
  if (shade) gsap.fromTo(shade, { opacity: 0 }, { opacity: 1, duration: 0.3, ease: 'power1.out', clearProps: 'opacity' })
  if (!panel) return
  if (kind === 'drawer') gsap.fromTo(panel, { xPercent: 100 }, { xPercent: 0, duration: 0.55, ease: 'expo.out', clearProps: 'transform' })
  else gsap.fromTo(panel, { opacity: 0, scale: 0.96, y: 10 }, { opacity: 1, scale: 1, y: 0, duration: 0.4, ease: 'power3.out', clearProps: 'opacity,transform' })
}

function startEnters() {
  const seen = new WeakSet<Element>()
  new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === 'attributes') {
        const d = r.target as HTMLElement
        if (d.tagName === 'DIALOG' && d.hasAttribute('open')) enter(d)
        continue
      }
      for (const n of r.addedNodes) {
        if (!(n instanceof HTMLElement)) continue
        for (const el of [n, ...n.querySelectorAll<HTMLElement>('[data-enter]')]) {
          if (!el.matches('[data-enter]') || seen.has(el)) continue
          seen.add(el)
          enter(el)
        }
      }
    }
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open'] })
}

// ── cards that tilt toward the pointer, with a soft light under it ───────────

function startTilt() {
  if (!window.matchMedia('(hover: hover)').matches) return
  let card: HTMLElement | null = null
  let rx: ((v: number) => void) | null = null
  let ry: ((v: number) => void) | null = null
  // each card's settle-back, so coming back to it before it ends can stop it
  // (its clearProps would otherwise wipe the new tilt's lift and perspective)
  const outs = new WeakMap<HTMLElement, gsap.core.Tween>()
  const leave = () => {
    if (!card) return
    if (reduced()) gsap.set(card, { clearProps: 'transform' })
    else outs.set(card, gsap.to(card, { rotationX: 0, rotationY: 0, y: 0, duration: 0.8, ease: 'elastic.out(1, 0.5)', clearProps: 'transform' }))
    card.style.removeProperty('--mx')
    card = null
  }
  document.addEventListener(
    'pointermove',
    (e) => {
      let el = (e.target as Element | null)?.closest?.<HTMLElement>('[data-tilt]') ?? null
      // not while the reveal still owns the card (it sets opacity while it plays), nor with reduced motion
      if (el && (el.style.opacity || el.hasAttribute('data-prep') || reduced())) el = null
      if (el !== card) {
        leave()
        if (!el) return
        card = el
        outs.get(el)?.kill()
        gsap.set(el, { transformPerspective: 900 })
        gsap.to(el, { y: -3, duration: 0.3 })
        rx = gsap.quickTo(el, 'rotationX', { duration: 0.5, ease: 'power3.out' })
        ry = gsap.quickTo(el, 'rotationY', { duration: 0.5, ease: 'power3.out' })
      }
      if (!el) return
      const r = el.getBoundingClientRect()
      const px = (e.clientX - r.left) / r.width
      const py = (e.clientY - r.top) / r.height
      rx?.((0.5 - py) * 6)
      ry?.((px - 0.5) * 6)
      el.style.setProperty('--mx', `${px * 100}%`)
      el.style.setProperty('--my', `${py * 100}%`)
    },
    { passive: true },
  )
  document.addEventListener('pointerleave', leave)
}

// ── small helpers the components share ───────────────────────────────────────

/** Counts a number up when it first shows; `format` turns the value into text. */
export function countUp(el: HTMLElement, to: number, format: (v: number) => string, duration = 1.2) {
  if (reduced()) return void (el.textContent = format(to))
  const o = { v: 0 }
  return gsap.to(o, { v: to, duration, ease: 'power2.out', onUpdate: () => void (el.textContent = format(o.v)) })
}

/** A button that leans toward the pointer a little and springs back. */
export function magnetic(el: HTMLElement, strength = 0.18, max = 6) {
  if (reduced() || window.matchMedia('(hover: none)').matches) return () => {}
  // made on the first hover: a quickTo is a paused tween in GSAP's global
  // timeline until it plays, so making it up front would keep every button
  // (and the page around it) alive after it leaves the page
  let x: ((v: number) => void) | undefined
  let y: ((v: number) => void) | undefined
  const move = (e: PointerEvent) => {
    if (reduced()) return
    x ??= gsap.quickTo(el, 'x', { duration: 0.4, ease: 'power3.out' })
    y ??= gsap.quickTo(el, 'y', { duration: 0.4, ease: 'power3.out' })
    const r = el.getBoundingClientRect()
    x(gsap.utils.clamp(-max, max, (e.clientX - (r.left + r.width / 2)) * strength))
    y(gsap.utils.clamp(-max, max, (e.clientY - (r.top + r.height / 2)) * strength))
  }
  const leave = () => (reduced() ? gsap.set(el, { x: 0, y: 0, scale: 1 }) : gsap.to(el, { x: 0, y: 0, scale: 1, duration: 0.7, ease: 'elastic.out(1, 0.45)' }))
  // a little squish when pressed
  const down = () => void (reduced() || gsap.to(el, { scale: 0.96, duration: 0.12, ease: 'power2.out' }))
  const up = () => void (reduced() || gsap.to(el, { scale: 1, duration: 0.5, ease: 'elastic.out(1, 0.5)' }))
  el.classList.add('magnet')
  el.addEventListener('pointermove', move)
  el.addEventListener('pointerleave', leave)
  el.addEventListener('pointerdown', down)
  el.addEventListener('pointerup', up)
  return () => {
    el.classList.remove('magnet')
    el.removeEventListener('pointermove', move)
    el.removeEventListener('pointerleave', leave)
    el.removeEventListener('pointerdown', down)
    el.removeEventListener('pointerup', up)
  }
}

/** Every .btn-primary on the page leans toward the pointer (added as they appear). */
let magnets = false
export function startMagnets() {
  if (magnets || typeof window === 'undefined' || reduced()) return
  magnets = true
  const done = new WeakSet<Element>()
  const scan = () => {
    for (const el of document.querySelectorAll<HTMLElement>('.btn-primary')) {
      if (done.has(el)) continue
      done.add(el)
      magnetic(el)
    }
  }
  let raf = 0
  new MutationObserver(() => {
    cancelAnimationFrame(raf)
    raf = requestAnimationFrame(scan)
  }).observe(document.body, { childList: true, subtree: true })
  scan()
}
