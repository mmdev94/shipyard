import { useRef } from 'react'
import { openReport } from '../lib/report.ts'
import { gsap, reduced, useGSAP } from '../lib/motion'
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

const WORD = 'MS COMPUTER'

/**
 * The platform's name across the whole footer, sized to fill its width at any
 * screen size (container query units), cut by the footer's bottom edge. When it
 * first comes into view its letters rise out of that edge one after another,
 * and as the page bottoms out it drifts the last bit up. Pointing at a letter
 * lifts it. Decoration only: the words are in the footer's text already.
 */
function Wordmark() {
  const box = useRef<HTMLDivElement>(null)
  useGSAP(
    () => {
      const el = box.current
      if (!el || reduced()) return
      const chars = el.querySelectorAll<HTMLElement>('[data-char]')
      const word = el.firstElementChild as HTMLElement
      gsap.set(chars, { yPercent: 110 })
      const io = new IntersectionObserver(
        ([e]) => {
          if (!e.isIntersecting) return
          io.disconnect()
          gsap.to(chars, { yPercent: 0, duration: 1.25, ease: 'expo.out', stagger: { each: 0.045 }, clearProps: 'transform' })
        },
        { threshold: 0.15 },
      )
      io.observe(el)
      // the last bit of scrolling lifts it into place
      let raf = 0
      const drift = () => {
        cancelAnimationFrame(raf)
        raf = requestAnimationFrame(() => {
          const r = el.getBoundingClientRect()
          const p = Math.min(1, Math.max(0, (window.innerHeight - r.top) / (r.height + 160)))
          gsap.set(word, { y: (1 - p) * 0.22 * r.height })
        })
      }
      drift()
      window.addEventListener('scroll', drift, { passive: true })
      window.addEventListener('resize', drift, { passive: true })
      return () => {
        io.disconnect()
        cancelAnimationFrame(raf)
        window.removeEventListener('scroll', drift)
        window.removeEventListener('resize', drift)
      }
    },
    { scope: box },
  )
  return (
    <div ref={box} aria-hidden="true" className="wordmark-box">
      <div className="t-wordmark">
        {[...WORD].map((c, i) =>
          c === ' ' ? (
            <span key={i} className="wordmark-space" />
          ) : (
            <span key={i} data-char className="wordmark-char">
              {c}
            </span>
          ),
        )}
      </div>
    </div>
  )
}

/** The footer on every page. */
export function ConversionPanel() {
  return (
    <footer className="overflow-hidden border-t border-line px-5 pt-14 md:px-8 md:pt-16">
      <div className="mx-auto grid max-w-shell gap-10 md:grid-cols-[1.4fr_repeat(3,1fr)]">
        <div>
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
            <ul className="mt-4 grid gap-2.5">
              {c.links.map(([label, to, out]) => (
                <li key={label}>
                  <a href={to} {...(out ? { target: '_blank', rel: 'noopener' } : {})} className="t-small text-ink2 transition-colors hover:text-ink">
                    {label}
                    {out ? ' ↗' : ''}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="mx-auto mt-16 max-w-frame md:mt-24">
        <p className="t-eyebrow">Built for</p>
        <Wordmark />
      </div>
    </footer>
  )
}
