import { href } from '../lib/route'
import { Reveal } from './Reveal'

type Feature = { title: string; body: string; link?: [string, string]; isNew?: boolean }
const GROUPS: { name: string; line: string; items: Feature[] }[] = [
  {
    name: 'Keep its data',
    line: 'What ms.computer doesn’t do by itself, and the proof that it works.',
    items: [
      { isNew: true, title: 'Storage', body: 'ms.computer has no database. Shipyard Store gives apps one anyway: comments, votes or scores that survive lost replicas and redeploys, in one pull request. Shipyard keeps its own data in it.', link: ['See it running', '#/storage'] },
      { isNew: true, title: 'Why ms.computer, measured', body: 'Push-to-live times from real deploys, uptime of every site checked around the clock, and the same page side by side with GitHub Pages. Signed, with the raw data.', link: ['See the numbers', '#/proof'] },
      { title: 'Showcase', body: 'Tag a repo ms-computer and it’s listed with its live site in the card. Deploys people list are kept in storage, and each is checked on GitHub.', link: ['Showcase', '#/showcase'] },
    ],
  },
  {
    name: 'Get it live',
    line: 'Any project, from a first check to the first deploy.',
    items: [
      { title: 'Check any repo', body: 'Every ms.computer rule, a leaked-key scan, and the exact file and line behind each finding. Re-checks itself when you push.', link: ['Try it', '#/'] },
      { title: 'Deploy three ways', body: 'One click with a token that never leaves the tab, a terminal script for the GitHub CLI, or by hand on GitHub’s own pages.' },
      { isNew: true, title: 'Move my site', body: 'On GitHub Pages, Netlify or Vercel? A move plan says what comes along, and one pull request switches it — redirects and headers included.', link: ['Move a site', '#/move'] },
      { isNew: true, title: 'Jekyll, Hugo, MkDocs, Zola', body: 'Static site generators deploy in one click too: the workflow installs the tool and builds for the site root — GitHub Pages sites included.' },
      { isNew: true, title: 'Python and Go servers', body: 'Flask, FastAPI, Gin, Echo and plain net/http — checked for what trips them up on ms.computer, then deployed and updated on every push.' },
      { isNew: true, title: 'Private repos', body: 'With GitHub connected, checks and fixes work on private repos too — read with your token, in your browser.' },
      { isNew: true, title: '“Deploy to Ms. Computer” button', body: 'Paste it in a README: visitors get their own copy of the project, live at their own address.', link: ['See it', '#/deploy/mmdev94/shipyard-test'] },
      { title: 'Start from a template', body: 'A page, a React app or a blog — in a new repo and live in about three minutes.', link: ['Templates', '#/new'] },
      { isNew: true, title: 'More fixes, one click each', body: 'Start scripts and Procfiles ms.computer accepts, $PORT, deep links in single-page apps, GitHub Pages base paths, SvelteKit and Astro to static — as pull requests.' },
    ],
  },
  {
    name: 'Keep it running',
    line: 'Everything after the first push.',
    items: [
      { title: 'Watch every deploy', body: 'Step-by-step progress, the reason in plain words when something fails, and the full log one click away.' },
      { title: 'Roll back', body: 'Every deploy on record; put any earlier commit back live at the same address, in one click.' },
      { title: 'Preview pull requests', body: 'Each pull request gets its own address, updated on every push and gone when it closes.' },
      { title: 'Fix it for me', body: 'Safe, mechanical fixes arrive as a pull request with the exact diff — nothing changes until you merge.' },
      { title: 'My sites', body: 'Every site in one place: redeploy, update the workflow, switch previews on, take one down.', link: ['My sites', '#/sites'] },
    ],
  },
]

/** One screen that shows everything Shipyard does — what's new in v2 first — with the roadmap one click away. */
export function Features() {
  return (
    <section id="features" className="px-6 py-20 md:px-14 md:py-28">
      <div className="mx-auto max-w-shell">
        <Reveal className="flex flex-wrap items-end justify-between gap-6">
          <div className="max-w-prose">
            <span className="eyebrow">Everything in v2</span>
            <h2 className="font-display mt-4 text-[clamp(2rem,4.5vw,3.3rem)] font-medium leading-[1.05] tracking-[-0.04em]">
              Keep its data. Get it live. Keep it running.
            </h2>
            <p className="mt-4 text-[1.05rem] leading-relaxed text-muted">
              No account: checks and deploys run in your browser and your own GitHub Actions. Shipyard’s only server keeps the public list of deploys.
            </p>
          </div>
          <a href={href.roadmap} className="shrink-0 border border-accent bg-accent px-5 py-3 font-semibold text-white transition-colors hover:bg-[#7d4ff0]">
            What shipped, and when — the roadmap →
          </a>
        </Reveal>
        {GROUPS.map((g) => (
          <div key={g.name} className="mt-14 first-of-type:mt-12">
            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
              <h3 className="font-display text-[1.5rem] font-semibold tracking-[-0.025em]">{g.name}</h3>
              <p className="text-[15px] text-muted">{g.line}</p>
            </div>
            <div className="mt-5 grid grid-cols-1 gap-px border border-line bg-line sm:grid-cols-2 lg:grid-cols-3">
              {g.items.map((f, i) => (
                <Reveal key={f.title} delay={0.03 * (i % 3)} className="flex flex-col bg-white p-6">
                  <h4 className="font-display text-[1.2rem] font-semibold tracking-[-0.02em]">
                    {f.title}
                    {f.isNew && <span className="ml-2 inline-block rounded-full bg-accentSoft px-2 py-0.5 align-middle font-sans text-[11px] font-bold tracking-normal text-accent2">New</span>}
                  </h4>
                  <p className="mt-2 flex-1 text-[14.5px] leading-relaxed text-muted">{f.body}</p>
                  {f.link && (
                    <a href={f.link[1]} className="mt-4 text-sm font-semibold text-accent hover:underline">
                      {f.link[0]} →
                    </a>
                  )}
                </Reveal>
              ))}
              {g.items.length % 3 === 2 && <span aria-hidden className="hidden bg-white lg:block" />}
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}
