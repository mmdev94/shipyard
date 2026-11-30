import { BackLink } from '../components/BackLink'
import { CopyButton } from '../components/CopyButton'
import { StoreSim } from '../components/StoreSim'
import { href } from '../lib/route'
import { storeSnippet } from '../lib/store.ts'
import { STORE_DEMO, STORE_PROOF } from '../lib/storeProof.ts'

// Each limit was measured from inside a running app on 2026-11-30, or is in
// the CLI's own docs (`mscomputer docs agents`).
const PROBLEM: [string, string][] = [
  ['No database, no disk', 'Only /tmp is writable: 64 MB, gone with the container.'],
  ['Three copies that share nothing', 'A note saved by one is unknown to the other two, and requests land on one at random.'],
  ['No way out', 'Apps can’t call the internet, so no hosted database either.'],
  ['Every update starts empty', 'A live app can’t be updated in place: the old version goes down, and its memory with it.'],
]
const HOW: [string, string][] = [
  ['Every write goes to all three', 'The browser signs the entry with a key only it has and sends it again until the replicas have confirmed it.'],
  ['Every read is checked', 'A page merges what replicas answer, newest entry first, and ignores anything without a valid signature.'],
  ['Changes show up live', 'The page holds a request open; the replica answers the moment something is written.'],
  ['Visitors repair the servers', 'Browsers keep a copy. When a replica comes back empty, the next visitor who has the data and reaches it puts it back.'],
  ['Deploys carry it over', 'The workflow reads the running app before replacing it, and starts the new version with the data inside. A copy of each read is kept for two weeks, for the day the app is down.'],
]
const LIMITS: [string, string][] = [
  ['It’s public', 'Anyone can read everything stored, and images on ms.computer are readable by every miner. No passwords, no private data.'],
  ['It’s small', '16 KB an entry, 1 MB a person, 32 MB in all, held in each replica’s memory.'],
  ['It agrees in the end, not at once', 'Two people changing one shared key at the same moment: the later one wins. There are no transactions, so it’s wrong for money or stock counts.'],
  ['It can be spammed', 'There are no accounts: anyone can write, with limits per address and per browser. You can name moderators, who remove entries for good.'],
  ['It can be lost', 'If every replica dies at once between deploys, what comes back is the last deploy’s copy and what returning visitors still hold.'],
  ['The page itself is trusted', 'Signatures stop a replica from faking entries, but it also serves the page’s code. The same is true of every site on ms.computer.'],
]

export function Storage() {
  const code = storeSnippet('guestbook', { notes: 'own' })
  return (
    <section className="px-6 py-14 md:px-14 md:py-20">
      <div className="mx-auto max-w-shell">
        <BackLink />
        <div className="mt-6 max-w-[800px]">
          <span className="eyebrow">Storage</span>
          <h1 className="font-display mt-4 text-[clamp(2.2rem,5vw,3.8rem)] font-medium leading-[1.02] tracking-[-0.035em]">Apps on ms.computer can remember now.</h1>
          <p className="mt-5 text-lg leading-relaxed text-muted">
            Comments, votes, scores, a guestbook: data that outlives a lost replica and a redeploy, on a platform with no database. One pull request adds it, with no account and no extra service.
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            {STORE_DEMO && (
              <a href={STORE_DEMO} target="_blank" rel="noopener" className="border border-accent bg-accent px-5 py-3 font-semibold text-white hover:bg-[#7d4ff0]">
                Open the live wall ↗
              </a>
            )}
            <a href={href.home} className="border border-line bg-white px-5 py-3 font-semibold text-ink hover:border-accent hover:text-accent">
              Add it to a repo
            </a>
            <a href={href.newSite('wall')} className="border border-line bg-white px-5 py-3 font-semibold text-ink hover:border-accent hover:text-accent">
              Start from the template
            </a>
          </div>
        </div>

        <div className="mt-14">
          <h2 className="font-display text-[clamp(1.5rem,3vw,2.1rem)] font-medium tracking-[-0.03em]">Try to break it</h2>
          <p className="mb-5 mt-2 max-w-[64ch] text-muted">A model that follows the store’s rules, running in this page. Visitors reach one random replica at a time, as on ms.computer.</p>
          <StoreSim />
        </div>

        {STORE_PROOF.length > 0 && (
          <div className="mt-16">
            <h2 className="font-display text-[clamp(1.5rem,3vw,2.1rem)] font-medium tracking-[-0.03em]">Measured on ms.computer</h2>
            <dl className="mt-6 grid gap-px border border-line bg-line sm:grid-cols-2 lg:grid-cols-4">
              {STORE_PROOF.map((p) => (
                <div key={p.label} className="flex flex-col bg-white p-5">
                  <dt className="order-2 mt-2 text-[14px] leading-relaxed text-muted">{p.label}</dt>
                  <dd className="font-display text-[1.9rem] font-semibold leading-none tracking-[-0.03em]">{p.value}</dd>
                </div>
              ))}
            </dl>
          </div>
        )}

        <div className="mt-16 grid gap-10 lg:grid-cols-2">
          <div>
            <h2 className="font-display text-[clamp(1.5rem,3vw,2.1rem)] font-medium tracking-[-0.03em]">What stands in the way</h2>
            <dl className="mt-5 divide-y divide-line border-y border-line">
              {PROBLEM.map(([t, d]) => (
                <div key={t} className="py-3.5">
                  <dt className="font-semibold text-ink">{t}</dt>
                  <dd className="mt-0.5 text-[15px] text-muted">{d}</dd>
                </div>
              ))}
            </dl>
          </div>
          <div>
            <h2 className="font-display text-[clamp(1.5rem,3vw,2.1rem)] font-medium tracking-[-0.03em]">How it gets around it</h2>
            <dl className="mt-5 divide-y divide-line border-y border-line">
              {HOW.map(([t, d]) => (
                <div key={t} className="py-3.5">
                  <dt className="font-semibold text-ink">{t}</dt>
                  <dd className="mt-0.5 text-[15px] text-muted">{d}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>

        <div className="mt-16">
          <h2 className="font-display text-[clamp(1.5rem,3vw,2.1rem)] font-medium tracking-[-0.03em]">The code you write</h2>
          <div className="mt-5 border border-line">
            <div className="flex items-center justify-between border-b border-line bg-bg2 px-4 py-2">
              <span className="font-mono text-[12px] text-muted">index.html</span>
              <CopyButton text={code} />
            </div>
            <pre className="font-mono overflow-x-auto bg-white p-4 text-[13px] leading-relaxed text-ink2" data-lenis-prevent>
              {code}
            </pre>
          </div>
        </div>

        <div className="mt-16">
          <h2 className="font-display text-[clamp(1.5rem,3vw,2.1rem)] font-medium tracking-[-0.03em]">What it isn’t</h2>
          <dl className="mt-5 grid gap-x-10 gap-y-5 sm:grid-cols-2 lg:grid-cols-3">
            {LIMITS.map(([t, d]) => (
              <div key={t}>
                <dt className="font-semibold text-ink">{t}</dt>
                <dd className="mt-1 text-[15px] leading-relaxed text-muted">{d}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-8 text-[15px] text-muted">
            The library is about 1,400 lines of plain JavaScript with no dependencies:{' '}
            <a href="https://github.com/mmdev94/shipyard/tree/v2/shipyard-store" target="_blank" rel="noopener" className="font-semibold text-accent underline underline-offset-2">
              read it on GitHub ↗
            </a>
          </p>
        </div>
      </div>
    </section>
  )
}
