import { Reveal } from './Reveal'
import { SITES } from '../lib/siteList.ts'
import { href } from '../lib/route'

// sites with a captured preview, each opening its page here (status, chat), not leaving Shipyard
const SHOWN = SITES.filter((s) => s.img?.startsWith('/previews/'))
  .slice(0, 6)
  .map((s) => ({ ...s, name: new URL(s.url).hostname.split('.')[0] }))

export function Gallery() {
  return (
    <section id="gallery" className="border-t border-line px-5 py-16 md:px-8 md:py-24">
      <div className="mx-auto max-w-shell">
        <Reveal className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-prose">
            <span className="eyebrow">Showcase</span>
            <h2 className="t-h2 mt-4">Live on ms.computer</h2>
            <p className="t-lead mt-3 text-muted">Sites people built, with their status and a chat for each.</p>
          </div>
          <a href={href.showcase} className="btn-secondary shrink-0 px-4 py-2">
            All sites →
          </a>
        </Reveal>
        <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {SHOWN.map((s) => (
            <a key={s.url} href={href.site(s.name)} className="lift group overflow-hidden rounded-2xl border border-line bg-surface shadow-card">
              <div className="aspect-[16/10] overflow-hidden border-b border-line bg-bg2">
                <img src={s.img} alt="" loading="lazy" data-settle className="h-full w-full object-cover object-top transition-transform duration-500 group-hover:scale-[1.03]" />
              </div>
              <div className="p-4">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="t-title truncate text-ink">{s.title}</h3>
                  <span className="t-label shrink-0 rounded-full border border-line px-2 py-0.5 text-muted">{s.tag}</span>
                </div>
                <p className="t-small mt-1 line-clamp-2 text-muted">{s.desc}</p>
              </div>
            </a>
          ))}
        </div>
      </div>
    </section>
  )
}
