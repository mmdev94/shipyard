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
            <h2 className="font-display text-[clamp(1.7rem,3.4vw,2.4rem)] font-semibold leading-[1.1]">Live on ms.computer</h2>
            <p className="mt-3 text-[1.02rem] text-muted">Sites people built, with their status and a chat for each.</p>
          </div>
          <a href={href.showcase} className="shrink-0 rounded-lg border border-line bg-surface px-4 py-2 text-[14px] font-medium text-ink2 shadow-card hover:border-ink/20">
            All sites →
          </a>
        </Reveal>
        <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {SHOWN.map((s) => (
            <a key={s.url} href={href.site(s.name)} className="group overflow-hidden rounded-xl border border-line bg-surface shadow-card transition-colors hover:border-ink/20">
              <div className="aspect-[16/10] overflow-hidden border-b border-line bg-bg2">
                <img src={s.img} alt="" loading="lazy" className="h-full w-full object-cover object-top transition-transform duration-500 group-hover:scale-[1.03]" />
              </div>
              <div className="p-4">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="truncate font-semibold text-ink">{s.title}</h3>
                  <span className="shrink-0 rounded-full border border-line px-2 py-0.5 text-[11px] text-muted">{s.tag}</span>
                </div>
                <p className="mt-1 line-clamp-2 text-[13.5px] leading-snug text-muted">{s.desc}</p>
              </div>
            </a>
          ))}
        </div>
      </div>
    </section>
  )
}
