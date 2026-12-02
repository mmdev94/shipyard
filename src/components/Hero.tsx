import { useEffect, useState, type FormEvent } from 'react'
import { parseRepoInput } from '../lib/checker/index.ts'
import { href, navigateTo } from '../lib/route'

// Real public repos that show each verdict — handy for a first look.
const EXAMPLES = [
  { label: 'satnaing/astro-paper', note: 'static' },
  { label: 'withastro/starlight', note: 'monorepo' },
  { label: 'fastapi/full-stack-fastapi-template', note: 'database' },
]

export function Hero({ initial, busy }: { initial?: string; busy: boolean }) {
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
  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    go(value)
  }

  return (
    <section id="top" className="relative isolate px-5 pb-12 pt-16 md:pb-16 md:pt-24">
      <div aria-hidden className="aurora" />
      <div aria-hidden className="grid-fade" />
      <div className="mx-auto w-full max-w-[780px] text-center">
        <a href="/storage" className="rise inline-flex items-center gap-2 rounded-full border border-line bg-surface/80 py-1 pl-1 pr-3 text-[13px] text-muted shadow-card backdrop-blur transition-colors hover:text-ink">
          <span className="rounded-full bg-accentSoft px-2 py-0.5 text-[12px] font-medium text-accentText">New</span>
          Storage for ms.computer apps
          <span aria-hidden>→</span>
        </a>
        <h1 className="rise font-display mt-6 text-[clamp(2.4rem,7.2vw,4.6rem)] font-semibold leading-[1.02] text-ink [animation-delay:60ms]">
          Deploy on every push.
          <span className="text-gradient block pb-1">Keep your data.</span>
        </h1>
        <p className="rise mx-auto mt-5 [animation-delay:120ms] max-w-[54ch] text-[clamp(1rem,1.7vw,1.15rem)] leading-relaxed text-muted">
          Paste a GitHub repo. Shipyard checks it against every ms.computer rule, puts it live on each push, and keeps your app’s data across updates.
        </p>

        <form onSubmit={onSubmit} className="rise mx-auto mt-9 max-w-[640px] [animation-delay:180ms]">
          <label htmlFor="repo" className="sr-only">GitHub repository</label>
          <div className="flex items-center gap-2 rounded-2xl border border-line bg-surface/90 p-1.5 shadow-[0_1px_2px_rgb(0_0_0/0.05),0_12px_32px_-16px_rgb(var(--accent)/0.35)] backdrop-blur transition-all focus-within:border-accent/60 focus-within:ring-4 focus-within:ring-accent/15">
            <span className="hidden pl-3 font-mono text-[14px] text-muted sm:block">github.com/</span>
            <input
              id="repo"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder="owner/repo"
              autoComplete="off"
              spellCheck={false}
              className="min-w-0 flex-1 bg-transparent px-3 py-2.5 font-mono text-[15px] text-ink outline-none placeholder:text-muted/60 sm:pl-0"
            />
            <button
              type="submit"
              disabled={busy}
              className="btn-primary shrink-0 rounded-xl px-4 py-2.5 text-[15px] disabled:opacity-70 sm:px-5"
            >
              {busy ? 'Checking…' : 'Check repo'}
            </button>
          </div>
        </form>
        {error && <p className="mt-3 text-sm text-danger">{error}</p>}
        <div className="rise mt-4 flex flex-wrap items-center justify-center gap-2 text-[13px] text-muted [animation-delay:240ms]">
          <span>Try</span>
          {EXAMPLES.map((ex) => (
            <button
              key={ex.label}
              type="button"
              onClick={() => {
                setValue(ex.label)
                go(ex.label)
              }}
              className="rounded-full border border-line bg-surface px-3 py-1 font-mono text-[12px] text-ink2 transition-colors hover:border-accent/50 hover:text-ink"
            >
              {ex.label}
            </button>
          ))}
        </div>
        <p className="rise mt-8 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-[14px] [animation-delay:300ms]">
          <a href="/new" className="font-medium text-ink2 underline decoration-line underline-offset-4 hover:decoration-ink">
            No repo yet? Start from a template
          </a>
          <a href="/move" className="font-medium text-ink2 underline decoration-line underline-offset-4 hover:decoration-ink">
            Move from Pages, Netlify or Vercel
          </a>
        </p>
      </div>
    </section>
  )
}
