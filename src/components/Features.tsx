import { href } from '../lib/route'
import { Reveal } from './Reveal'

type Tool = { title: string; body: string; link: [string, string]; icon: string }

// Six things, each one click from here. The details live on their own pages.
const TOOLS: Tool[] = [
  {
    title: 'Check any repo',
    body: 'Every ms.computer rule, a leaked-key scan, and the file and line behind each finding. One-click fixes arrive as pull requests.',
    link: ['Check a repo', href.home],
    icon: 'M4 12l5 5L20 6',
  },
  {
    title: 'Deploy on every push',
    body: 'One click, a terminal script or by hand. Watch each step, preview pull requests, roll back to any commit.',
    link: ['Your sites', href.sites],
    icon: 'M12 19V5M5 12l7-7 7 7',
  },
  {
    title: 'Storage',
    body: 'ms.computer has no database. Shipyard Store keeps comments, votes and scores across redeploys, in one pull request.',
    link: ['How it works', href.store],
    icon: 'M4 7c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3Zm0 0v10c0 1.7 3.6 3 8 3s8-1.3 8-3V7M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
  },
  {
    title: 'Showcase and chat',
    body: 'Every ms.computer site with its live status and its own chat. Share a site, react, and tell its maker what you think.',
    link: ['Open the showcase', href.showcase],
    icon: 'M4 5h16v11H8l-4 4V5Z',
  },
  {
    title: 'Templates',
    body: 'A page, a React app or a blog, in a new repo of yours and live in about three minutes.',
    link: ['Start one', href.newSite()],
    icon: 'M12 5v14M5 12h14',
  },
  {
    title: 'Move a site',
    body: 'From GitHub Pages, Netlify or Vercel: a move plan, then one pull request that switches it, redirects included.',
    link: ['Move my site', href.move],
    icon: 'M5 12h14M13 6l6 6-6 6',
  },
]

export function Features() {
  return (
    <section id="features" className="px-5 py-16 md:px-8 md:py-24">
      <div className="mx-auto max-w-shell">
        <Reveal className="max-w-prose">
          <span className="eyebrow">What it does</span>
          <h2 className="font-display mt-4 text-[clamp(1.8rem,3.4vw,2.5rem)] font-semibold leading-[1.1] tracking-[-0.03em]">Everything from first check to the thousandth push</h2>
          <p className="mt-3 text-[1.02rem] leading-relaxed text-muted">
            No account. Checks run in your browser; deploys run in your own GitHub Actions.
          </p>
        </Reveal>
        <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {TOOLS.map((t) => (
            <a key={t.title} href={t.link[1]} data-tilt className="lift group flex flex-col rounded-2xl border border-line bg-surface p-5 shadow-card">
              <span data-pop className="grid h-10 w-10 place-items-center rounded-xl border border-accent/20 bg-accentSoft text-accentText transition-colors group-hover:bg-accent group-hover:text-white">
                <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path data-draw d={t.icon} />
                </svg>
              </span>
              <h3 className="mt-4 text-[1.05rem] font-semibold text-ink">{t.title}</h3>
              <p className="mt-1.5 flex-1 text-[14.5px] leading-relaxed text-muted">{t.body}</p>
              <span className="mt-4 text-[14px] font-medium text-accentText">
                {t.link[0]} <span className="inline-block transition-transform group-hover:translate-x-0.5">→</span>
              </span>
            </a>
          ))}
        </div>
      </div>
    </section>
  )
}
