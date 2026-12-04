import { Fragment, useEffect, useRef, useState, type FormEvent } from 'react'
import { gsap, reduced, useGSAP, whenRevealsFree } from '../lib/motion'
import { parseRepoInput } from '../lib/checker/index.ts'
import { href, navigateTo } from '../lib/route'

// Real public repos that show each verdict — handy for a first look.
const EXAMPLES = [
  { label: 'satnaing/astro-paper', note: 'static' },
  { label: 'withastro/starlight', note: 'monorepo' },
  { label: 'fastapi/full-stack-fastapi-template', note: 'database' },
]

/** The home page's headline and repo box; `titleAs="h2"` where another page shows it under its own h1 (/motion). */
export function Hero({ initial, busy, titleAs: Title = 'h1' }: { initial?: string; busy: boolean; titleAs?: 'h1' | 'h2' }) {
  const [value, setValue] = useState(initial ?? '')
  const [error, setError] = useState('')
  useEffect(() => {
    if (initial) setValue(initial)
  }, [initial])

  const go = (raw: string) => {
    const ref = parseRepoInput(raw)
    if (!ref) {
      setError('Paste a public GitHub repo — like owner/repo or a github.com link.')
      return
    }
    setError('')
    const next = href.check(ref.owner, ref.repo, ref.branch)
    // same repo again: the address doesn't change, so ask the checker directly
    if (next === window.location.pathname) window.dispatchEvent(new Event('shipyard:recheck'))
    else navigateTo(next)
  }
  // First the glow blooms: it grows out of the top centre into its resting
  // place, and the grid fades in under it. Then the headline rises word by
  // word from behind its line, the second line follows with its colours
  // sweeping through, and the rest settles in. Everything starts hidden at
  // once; it plays when the page curtain has lifted (straight away on a first
  // visit).
  const box = useRef<HTMLElement>(null)
  useGSAP(
    () => {
      if (reduced()) return
      const q = gsap.utils.selector(box)
      const tl = gsap
        .timeline({ paused: true, defaults: { ease: 'expo.out' } })
        .fromTo(q('.aurora'), { opacity: 0, scale: 0.3, transformOrigin: '50% 0%' }, { opacity: 1, scale: 1, duration: 1.6, ease: 'power3.out', clearProps: 'opacity,transform,transformOrigin' }, 0)
        .fromTo(q('.grid-fade'), { opacity: 0 }, { opacity: 1, duration: 1.3, ease: 'power2.out', clearProps: 'opacity' }, 0.2)
        .from(q('[data-word]'), { yPercent: 110, duration: 0.9, stagger: 0.07 }, 0.7)
        .from(q('[data-line]'), { y: 28, opacity: 0, clipPath: 'inset(0% 0% 100% 0%)', duration: 0.9, clearProps: 'clipPath' }, 0.95)
        .fromTo(q('[data-line]'), { backgroundPosition: '100% 0%' }, { backgroundPosition: '0% 0%', duration: 1.8, ease: 'power2.inOut' }, 1.0)
        .from(q('[data-intro]'), { y: 16, opacity: 0, duration: 0.7, stagger: 0.07, ease: 'power3.out', clearProps: 'transform,opacity' }, 0.85)
      whenRevealsFree(() => tl.play())
    },
    { scope: box },
  )

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    go(value)
  }

  return (
    <section ref={box} data-no-reveal id="top" className="relative isolate px-5 pb-12 pt-16 md:pb-16 md:pt-24">
      <div aria-hidden className="aurora" />
      <div aria-hidden className="grid-fade" />
      <div className="mx-auto w-full max-w-[880px] text-center">
        <a href="/storage" data-intro className="t-button inline-flex items-center gap-2 rounded-full border border-line bg-surface/80 py-1 pl-1 pr-3 text-muted shadow-card backdrop-blur transition-colors hover:text-ink">
          <span className="t-label rounded-full bg-accentSoft px-2 py-0.5 text-accentText">New</span>
          Storage for ms.computer apps
          <span aria-hidden>→</span>
        </a>
        <Title className="t-display mt-6 text-ink">
          {'Deploy on every push.'.split(' ').map((w, i) => (
            <Fragment key={i}>
              <span className="inline-block overflow-hidden pb-[0.06em] align-top">
                <span data-word className="inline-block">{w}</span>
              </span>{' '}
            </Fragment>
          ))}
          <span data-line className="text-gradient block pb-1">Keep your data.</span>
        </Title>
        {/* 54 of Geist's zeros, in em not ch: the box keeps its width while the fallback font shows */}
        <p data-intro className="t-lead mx-auto mt-5 max-w-[35.1em] text-muted">
          Paste a GitHub repo. Shipyard checks it against every ms.computer rule, puts it live on each push, and keeps your app’s data across updates.
        </p>

        <form onSubmit={onSubmit} data-intro className="mx-auto mt-9 max-w-[640px]">
          <label htmlFor="repo" className="sr-only">GitHub repository</label>
          <div className="flex items-center gap-2 rounded-2xl border border-line bg-surface/90 p-1.5 shadow-[0_1px_2px_rgb(0_0_0/0.05),0_12px_32px_-16px_rgb(var(--accent)/0.35)] backdrop-blur transition-all focus-within:border-accent/60 focus-within:ring-4 focus-within:ring-accent/15">
            <span className="t-body hidden pl-3 font-mono text-muted sm:block">github.com/</span>
            <input
              id="repo"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder="owner/repo"
              autoComplete="off"
              spellCheck={false}
              className="t-body min-w-0 flex-1 bg-transparent px-3 py-2.5 font-mono text-ink outline-none placeholder:text-muted/60 sm:pl-0"
            />
            <button
              type="submit"
              disabled={busy}
              className="btn-primary t-button-lg shrink-0 rounded-xl px-4 py-2.5 disabled:opacity-70 sm:px-5"
            >
              {busy ? 'Checking…' : 'Check repo'}
            </button>
          </div>
        </form>
        {error && <p className="t-small mt-3 text-danger">{error}</p>}
        <div data-intro className="t-fine mt-4 flex flex-wrap items-center justify-center gap-2 text-muted">
          <span>Try</span>
          {EXAMPLES.map((ex) => (
            <button
              key={ex.label}
              type="button"
              onClick={() => {
                setValue(ex.label)
                go(ex.label)
              }}
              className="t-fine rounded-full border border-line bg-surface px-3 py-1 font-mono text-ink2 transition-colors hover:border-accent/50 hover:text-ink"
            >
              {ex.label}
            </button>
          ))}
        </div>
        <p data-intro className="mt-8 flex flex-wrap items-center justify-center gap-x-5 gap-y-2">
          <a href="/new" className="t-button text-ink2 underline decoration-line underline-offset-4 hover:decoration-ink">
            No repo yet? Start from a template
          </a>
          <a href="/move" className="t-button text-ink2 underline decoration-line underline-offset-4 hover:decoration-ink">
            Move from Pages, Netlify or Vercel
          </a>
        </p>
      </div>
    </section>
  )
}
