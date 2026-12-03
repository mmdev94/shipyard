import { gsap } from 'gsap'
import { useGSAP } from '@gsap/react'

// Shipyard's motion, all in one place. Short and calm: 0.35–0.8 s, things
// rise into place and settle; only transform and opacity move, nothing waits
// on an animation to be clicked, and each thing animates once, when it first
// appears. Everything here is off for people who ask their system for less
// motion.

gsap.registerPlugin(useGSAP)
gsap.defaults({ ease: 'power3.out', duration: 0.6 })

export { gsap, useGSAP }

export const reduced = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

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
  ['.page-title, h2.font-display, [data-reveal="title"]', 'title'],
  ['.eyebrow, .page-lead, h2.font-display + p, [data-reveal="text"]', 'text'],
  ['[data-reveal], .lift, article, figure', 'item'],
]
const ALL = KINDS.map(([sel]) => sel).join(', ')
const kindOf = (el: Element): Kind => KINDS.find(([sel]) => el.matches(sel))?.[1] ?? 'item'

function prep(el: HTMLElement, k: Kind) {
  // CSS transitions on the same properties would fight the tweens
  if (k === 'bars') return void gsap.set(el.children, { scaleY: 0, transformOrigin: '50% 100%' })
  if (k === 'wave') return void gsap.set(el.querySelectorAll('[data-cell]'), { opacity: 0, scale: 0.4 })
  if (k === 'pop') return void gsap.set(el, { scale: 0, opacity: 0, transition: 'none' })
  if (k === 'title') return void gsap.set(el, { opacity: 0, y: 26, clipPath: 'inset(0% 0% 100% 0%)', transition: 'none' })
  gsap.set(el, { opacity: 0, y: k === 'text' ? 12 : 28, transition: 'none' })
}

function play(el: HTMLElement, k: Kind, delay: number) {
  const done = { clearProps: 'opacity,transform,clipPath,transition' }
  if (k === 'bars') {
    const kids = el.children
    return void gsap.to(kids, { scaleY: 1, duration: 0.55, ease: 'back.out(1.6)', delay, stagger: { amount: 0.45 }, clearProps: 'transform' })
  }
  if (k === 'wave') {
    const cells = el.querySelectorAll('[data-cell]')
    return void gsap.to(cells, { opacity: 1, scale: 1, duration: 0.45, ease: 'back.out(1.8)', delay, stagger: { amount: 0.6, grid: 'auto', from: 'start' }, clearProps: 'opacity,transform' })
  }
  if (k === 'pop') return void gsap.to(el, { scale: 1, opacity: 1, duration: 0.6, ease: 'back.out(2.2)', delay, ...done })
  if (k === 'title') return void gsap.to(el, { opacity: 1, y: 0, clipPath: 'inset(0% 0% -15% 0%)', duration: 0.8, ease: 'expo.out', delay, overwrite: true, ...done })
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

let started = false
export function startReveals() {
  if (started || typeof window === 'undefined' || reduced() || !('IntersectionObserver' in window)) return
  started = true
  const seen = new WeakSet<Element>()

  const io = new IntersectionObserver(
    (entries) => {
      const shown = entries.filter((e) => e.isIntersecting).map((e) => e.target as HTMLElement)
      if (!shown.length) return
      for (const el of shown) io.unobserve(el)
      // in reading order, all in one short wave
      const each = stagger(shown.length)
      shown.forEach((el, i) => play(el, kindOf(el), i * each))
    },
    { rootMargin: '0px 0px -6% 0px' },
  )

  const scan = () => {
    const fresh = [...document.querySelectorAll<HTMLElement>(`[data-motion] :is(${ALL})`)].filter(
      (el) => !seen.has(el) && !el.closest('[data-no-reveal], dialog, [role="dialog"]'),
    )
    for (const el of fresh) {
      seen.add(el)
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
  startTilt()
  startEnters()
}

// ── dialogs and drawers arrive instead of appearing ─────────────────────────

function enter(el: HTMLElement) {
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
  const leave = () => {
    if (!card) return
    gsap.to(card, { rotationX: 0, rotationY: 0, y: 0, duration: 0.8, ease: 'elastic.out(1, 0.5)', clearProps: 'transform' })
    card.style.removeProperty('--mx')
    card = null
  }
  document.addEventListener(
    'pointermove',
    (e) => {
      const el = (e.target as Element | null)?.closest?.<HTMLElement>('[data-tilt]') ?? null
      if (el !== card) {
        leave()
        if (!el) return
        card = el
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
  const x = gsap.quickTo(el, 'x', { duration: 0.4, ease: 'power3.out' })
  const y = gsap.quickTo(el, 'y', { duration: 0.4, ease: 'power3.out' })
  const move = (e: PointerEvent) => {
    const r = el.getBoundingClientRect()
    x(gsap.utils.clamp(-max, max, (e.clientX - (r.left + r.width / 2)) * strength))
    y(gsap.utils.clamp(-max, max, (e.clientY - (r.top + r.height / 2)) * strength))
  }
  const leave = () => gsap.to(el, { x: 0, y: 0, scale: 1, duration: 0.7, ease: 'elastic.out(1, 0.45)' })
  // a little squish when pressed
  const down = () => gsap.to(el, { scale: 0.96, duration: 0.12, ease: 'power2.out' })
  const up = () => gsap.to(el, { scale: 1, duration: 0.5, ease: 'elastic.out(1, 0.5)' })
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
