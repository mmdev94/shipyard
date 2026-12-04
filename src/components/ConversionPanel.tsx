import { useRef, type CSSProperties } from 'react'
import { openReport } from '../lib/report.ts'
import { gsap, reduced, useGSAP, whenRevealsFree } from '../lib/motion'
import { Logo } from './Logo'
import { MotionSwitch } from './MotionSwitch'

const COLUMNS: { title: string; links: [string, string, boolean?][] }[] = [
  { title: 'Product', links: [['Check a repo', '/'], ['Templates', '/new'], ['Showcase', '/showcase'], ['My sites', '/sites']] },
  { title: 'Docs', links: [['What runs on ms.computer', '/rules'], ['Storage', '/storage'], ['Why ms.computer', '/proof'], ['Move a site', '/move'], ['Motion', '/motion']] },
  {
    title: 'Community',
    links: [
      ['ms.computer', 'https://ms.computer', true],
      ['Source on GitHub', `https://github.com/${__REPO__}`, true],
      ['Discord', 'https://discord.gg/52fa9qHFfJ', true],
      ['X', 'https://x.com/ms_computer', true],
    ],
  },
]

/**
 * The giant word, as measured in Geist 600 (ink width in em, the first
 * letter's side bearing, and the kerning that separate letter boxes lose).
 * For a giant "Shipyard" instead: { word: 'Shipyard', k: 3.81, lsb: 0.052,
 * kern: { Sh: 0.009, hi: -0.006, ip: 0.006, py: -0.028, ya: -0.027, ar: -0.002, rd: -0.04 } }
 * with a raised baseline (its p and y have descenders).
 */
const MARK = { word: 'MS COMPUTER', k: 6.76, lsb: 0.08, kern: { MS: -0.016, OM: 0.009, MP: -0.016, TE: -0.022, ER: -0.005 } as Record<string, number> }

/**
 * The platform's name across the footer's columns, its ink running edge to
 * edge at any width (container query units), standing on the footer's bottom
 * edge and fading toward it. When it first comes into view (after the page
 * curtain has lifted and the font is in) its letters rise out of that edge one
 * after another, and it lifts the last bit as the page bottoms out. Pointing at
 * a letter turns it violet and lifts it, its neighbours a little. Decoration
 * only: the words are in the footer's text already.
 */
function Wordmark() {
  const box = useRef<HTMLDivElement>(null)
  useGSAP(
    () => {
      const el = box.current
      if (!el || reduced()) return
      const row = el.firstElementChild as HTMLElement
      const chars = el.querySelectorAll<HTMLElement>('[data-char]')
      // no CSS transform transition while GSAP owns the letters (it would slide
      // them down before they rise, and lag every frame of the rise); the
      // stylesheet's comes back with clearProps, for the pointed-at lift
      gsap.set(chars, { yPercent: 100, transition: 'color 0.35s ease' })
      const rise = () =>
        reduced()
          ? gsap.set(chars, { clearProps: 'transform,transition' })
          : gsap.to(chars, { yPercent: 0, duration: 1.1, ease: 'expo.out', stagger: 0.05, clearProps: 'transform,transition' })
      const io = new IntersectionObserver(
        ([e]) => {
          if (!e.isIntersecting) return
          io.disconnect()
          void document.fonts.ready.then(() => whenRevealsFree(rise))
        },
        { threshold: 0.2 },
      )
      io.observe(el)
      // the last bit of scrolling lifts it into place
      const lift = gsap.quickSetter(row, 'yPercent')
      let raf = 0
      const follow = () => {
        cancelAnimationFrame(raf)
        raf = requestAnimationFrame(() => {
          // where it sits in the page, not on screen: the page-change curtain
          // slides #main up and back with no scroll event to follow it
          let top = -window.scrollY
          for (let n: HTMLElement | null = el; n; n = n.offsetParent as HTMLElement | null) top += n.offsetTop
          const h = el.offsetHeight
          if (h) lift(reduced() ? 0 : (1 - gsap.utils.clamp(0, 1, (window.innerHeight - top) / h)) * 24)
        })
      }
      follow()
      window.addEventListener('scroll', follow, { passive: true })
      window.addEventListener('resize', follow, { passive: true })
      // the page above it changes height without a scroll: another page, data
      // arriving, a panel opening (the footer stays mounted between pages)
      const ro = new ResizeObserver(follow)
      ro.observe(document.body)
      return () => {
        io.disconnect()
        ro.disconnect()
        cancelAnimationFrame(raf)
        window.removeEventListener('scroll', follow)
        window.removeEventListener('resize', follow)
      }
    },
    { scope: box },
  )
  const letters = [...MARK.word]
  return (
    <div ref={box} aria-hidden="true" className="wordmark" style={{ '--k': MARK.k, '--lsb': MARK.lsb } as CSSProperties}>
      <div className="wordmark-row">
        {letters.map((c, i) => {
          if (c === ' ') return <span key={i} className="wordmark-gap" />
          const kern = MARK.kern[c + (letters[i + 1] ?? '')]
          return (
            <span key={i} data-char className="wordmark-char" style={kern ? { marginRight: `${kern}em` } : undefined}>
              {c}
            </span>
          )
        })}
      </div>
    </div>
  )
}

/** The footer on every page. */
export function ConversionPanel() {
  return (
    <footer className="overflow-hidden border-t border-line px-5 pt-14 md:px-8 md:pt-16">
      {/* phones: the brand on top, the link lists two to a row under it */}
      <div className="mx-auto grid max-w-shell grid-cols-2 gap-x-6 gap-y-10 sm:grid-cols-3 md:grid-cols-[1.4fr_repeat(3,1fr)]">
        <div className="col-span-full md:col-span-1">
          <Logo />
          <p className="t-fine mt-4 max-w-[34ch]">Community-built for the ms.computer website competition. Not an official ms.computer product.</p>
          <button type="button" onClick={() => openReport()} className="t-small mt-4 text-ink2 underline decoration-line underline-offset-4 hover:decoration-ink">
            Report a problem
          </button>
          {/* animations: follow the system, or on / off for this browser */}
          <div className="t-fine mt-5 flex flex-wrap items-center gap-2">
            <span>Animations</span>
            <MotionSwitch />
          </div>
        </div>
        {COLUMNS.map((c) => (
          <div key={c.title}>
            <p className="t-label">{c.title}</p>
            <ul className="mt-3 grid gap-0.5 sm:mt-4 sm:gap-2.5">
              {c.links.map(([label, to, out]) => (
                <li key={label}>
                  <a href={to} {...(out ? { target: '_blank', rel: 'noopener' } : {})} className="t-small inline-block py-1.5 text-ink2 transition-colors hover:text-ink sm:py-0">
                    {label}
                    {out ? ' ↗' : ''}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      {/* the same column as the links above, so the word lines up with them;
          label and word are one decoration (the footer's text names
          ms.computer already), so screen readers and print skip both */}
      <div aria-hidden="true" className="mx-auto mt-[clamp(4.5rem,3.39rem+4.57vw,7.5rem)] max-w-shell print:hidden">
        <p className="eyebrow">Built for</p>
        <Wordmark />
      </div>
    </footer>
  )
}
