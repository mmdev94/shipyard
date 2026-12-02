import { Reveal } from './Reveal'
import { SITES } from '../lib/siteList.ts'

// only entries with a captured preview image are shown
const WITH_PREVIEW = SITES.filter((s) => s.img?.startsWith('/previews/'))

// image ratios all sit near 4:3 — just enough to nudge card bottoms slightly
// out of lockstep without the dramatic stagger
const RATIOS = [1.4, 1.28, 1.34, 1.46, 1.3, 1.38, 1.25]

export function Gallery() {
  return (
    <section id="gallery" className="py-20 md:py-28">
      <div className="mx-auto max-w-shell px-6 md:px-14">
        {/* header row — title left, CTA right */}
        <Reveal className="mb-12 flex flex-wrap items-end justify-between gap-6">
          <div className="max-w-prose">
            <span className="eyebrow">Built on ms.computer</span>
            <h2 className="font-display mt-4 text-[clamp(2rem,4.5vw,3.4rem)] font-medium leading-[1.1] tracking-[-0.04em]">
              See what's shipping.
            </h2>
            <p className="mt-4 text-[1.05rem] text-muted">
              Real sites, apps and games already live on the network — each deployed in a single upload.
            </p>
          </div>
          <a
            href="#/showcase"
            className="shrink-0 rounded-full bg-dark px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#2a2c34]"
          >
            Open the showcase →
          </a>
        </Reveal>

        {/* uniform bento grid — big image, minimal content; items-start lets
            titles of different lengths vary the bottom slightly (not much) */}
        <div className="grid items-start gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {WITH_PREVIEW.map((s, i) => (
            <a
              key={s.url}
              href={s.url}
              target="_blank"
              rel="noopener"
              className="group flex flex-col overflow-hidden rounded-2xl border border-line bg-white shadow-[0_1px_0_rgba(20,16,30,0.04)] transition-all duration-200 hover:-translate-y-1 hover:border-ink/20 hover:shadow-[0_28px_56px_-24px_rgba(20,16,30,0.4)]"
            >
              <div className="overflow-hidden border-b border-line">
                <img
                  src={s.img}
                  alt={`${s.title} preview`}
                  loading="lazy"
                  style={{ aspectRatio: String(RATIOS[i % RATIOS.length]) }}
                  className="w-full object-cover object-top transition-transform duration-500 group-hover:scale-[1.05]"
                />
              </div>
              <div className="flex flex-1 flex-col p-5">
                <div className="flex items-center justify-between gap-3">
                  <span className="inline-flex rounded-full border border-line px-3 py-1 font-mono text-[10px] uppercase tracking-[0.14em] text-muted">
                    {s.tag}
                  </span>
                  <span className="font-mono text-xs text-muted2">by {s.author}</span>
                </div>
                <h3 className="font-display mt-3 line-clamp-2 text-[1.15rem] font-medium leading-snug text-ink group-hover:text-accent">
                  {s.title}
                </h3>
              </div>
            </a>
          ))}

          {/* your site */}
          <a
            href="https://ms.computer/start"
            target="_blank"
            rel="noopener"
            className="group flex min-h-[320px] flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-accent/50 bg-accentSoft p-8 text-center transition-colors hover:bg-[#e9ddff]"
          >
            <span className="font-display text-xl font-medium text-accent">Your site here →</span>
            <span className="text-sm text-muted">Deploy in one upload. Free at launch.</span>
          </a>
        </div>

        <p className="font-mono mt-8 text-center text-xs text-muted2">{WITH_PREVIEW.length} live · more every day</p>
      </div>
    </section>
  )
}
