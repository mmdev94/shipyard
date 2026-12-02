import { useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { Logo } from './Logo'
import { SessionChip } from './Connect'
import { useSession } from '../lib/github/client.ts'
import { setActivityOpen } from '../lib/github/activity.ts'
import { useRoute, type Route } from '../lib/route'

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

const linkClass = (on: boolean) =>
  `relative rounded-full px-3.5 py-1.5 text-[14px] font-medium transition-colors ${on ? 'text-ink' : 'text-muted hover:text-ink'}`

/** The highlight behind the current page's link; it slides from one link to the next. */
function Pill() {
  return (
    <motion.span
      layoutId="nav-pill"
      transition={{ type: 'spring', stiffness: 420, damping: 36 }}
      className="absolute inset-0 -z-10 rounded-full border border-line bg-surface shadow-card"
    />
  )
}

function DocsMenu({ page }: { page: Page }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const on = DOCS.some((d) => d.pages.includes(page))
  useEffect(() => setOpen(false), [page])
  useEffect(() => {
    if (!open) return
    const away = (e: Event) => box.current && !box.current.contains(e.target as Node) && setOpen(false)
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', key)
    }
  }, [open])
  return (
    <div ref={box} className="relative">
      <button type="button" aria-expanded={open} aria-haspopup="true" onClick={() => setOpen((o) => !o)} className={`${linkClass(on || open)} inline-flex items-center gap-1`}>
        {on && <Pill />}
        Docs
        <svg viewBox="0 0 16 16" className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden>
          <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && (
        <div className="absolute left-1/2 top-full z-50 mt-3 w-[330px] -translate-x-1/2 animate-[pop-in_.16s_ease-out] rounded-2xl border border-line bg-surface p-1.5 shadow-pop">
          {DOCS.map((d) => (
            <a key={d.href} href={d.href} onClick={() => setOpen(false)} className={`block rounded-xl px-3 py-2.5 transition-colors hover:bg-bg2 ${d.pages.includes(page) ? 'bg-bg2' : ''}`}>
              <span className="block text-[14px] font-medium text-ink">{d.label}</span>
              <span className="block text-[13px] leading-snug text-muted">{d.note}</span>
            </a>
          ))}
        </div>
      )}
    </div>
  )
}

export function Nav() {
  const session = useSession()
  const { page } = useRoute()
  const [open, setOpen] = useState(false)
  useEffect(() => setOpen(false), [page])

  return (
    <header className="sticky top-0 z-40 w-full border-b border-line/70 bg-bg/75 backdrop-blur-xl backdrop-saturate-150">
      <div className="mx-auto flex h-16 max-w-frame items-center gap-4 whitespace-nowrap px-4 sm:px-6 md:px-8 lg:grid lg:grid-cols-[1fr_auto_1fr]">
        <a href="/" aria-label="Shipyard home" className="shrink-0 justify-self-start">
          <Logo />
        </a>
        <nav aria-label="Main" className="isolate hidden items-center gap-0.5 rounded-full border border-line bg-bg2/70 p-1 lg:flex">
          {MAIN.map((l) => {
            const on = l.pages.includes(page)
            return (
              <a key={l.href} href={l.href} aria-current={on ? 'page' : undefined} className={linkClass(on)}>
                {on && <Pill />}
                {l.label}
              </a>
            )
          })}
          <DocsMenu page={page} />
        </nav>
        <span className="ml-auto flex shrink-0 items-center gap-3 justify-self-end">
          <SessionChip />
          {page !== 'home' && (
            <a
              href="/"
              onClick={() => setTimeout(() => document.getElementById('repo')?.focus(), 80)}
              className="btn-primary hidden px-4 py-2 text-[14px] sm:inline-flex"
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
            <svg viewBox="0 0 20 20" className="h-4 w-4" aria-hidden>
              {open ? (
                <path d="M5 5l10 10M15 5L5 15" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
              ) : (
                <path d="M3 6h14M3 10h14M3 14h14" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
              )}
            </svg>
          </button>
        </span>
      </div>
      {open && (
        <nav id="mobile-menu" aria-label="Menu" className="max-h-[calc(100dvh-64px)] animate-[pop-in_.16s_ease-out] overflow-y-auto border-t border-line bg-bg px-4 pb-5 pt-3 sm:px-6 lg:hidden">
          <div className="mx-auto grid max-w-shell gap-1">
            {MAIN.map((l) => (
              <a key={l.href} href={l.href} onClick={() => setOpen(false)} className={`rounded-lg px-3 py-2.5 text-[16px] font-medium ${l.pages.includes(page) ? 'bg-bg2 text-ink' : 'text-ink2'}`}>
                {l.label}
              </a>
            ))}
            <p className="mt-3 px-3 font-mono text-[11px] uppercase tracking-[0.08em] text-muted">Docs</p>
            {DOCS.map((d) => (
              <a key={d.href} href={d.href} onClick={() => setOpen(false)} className={`rounded-lg px-3 py-2 ${d.pages.includes(page) ? 'bg-bg2' : ''}`}>
                <span className="block text-[15px] font-medium text-ink2">{d.label}</span>
                <span className="block text-[13px] text-muted">{d.note}</span>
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
                className="shrink-0 rounded-lg border border-line px-2.5 py-1.5 text-[12px] font-medium text-muted hover:text-ink"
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
