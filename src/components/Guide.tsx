import { GUIDE, CLIPS } from './clips/clips'
import { Stage, useClipTime, type Clip } from './clips/kit'
import { Reveal } from './Reveal'
import { scrollPageTo } from '../lib/smooth'

function ClipCard({ clip, n }: { clip: Clip; n?: number }) {
  const { box, t } = useClipTime(clip.duration)
  return (
    <figure ref={box} className="overflow-hidden rounded-2xl border border-line bg-surface shadow-card">
      <Stage height={536}>{clip.render(t, true)}</Stage>
      <figcaption className="flex items-start gap-3 border-t border-line px-5 py-4">
        {n !== undefined ? (
          <span data-pop className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-accent font-mono text-[13px] font-semibold text-white">{n}</span>
        ) : (
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full border border-accent font-mono text-[13px] font-semibold text-accent">?</span>
        )}
        <span>
          <span className="block font-semibold text-ink">{clip.title}</span>
          <span className="block text-[14px] text-muted">{clip.caption}</span>
        </span>
      </figcaption>
    </figure>
  )
}

/** For first-timers: what using Shipyard looks like, in three short loops. */
export function Guide() {
  return (
    <section id="how" className="border-t border-line bg-bg2 px-5 py-16 md:px-8 md:py-24">
      <div className="mx-auto max-w-shell">
        <Reveal className="max-w-prose">
          <span className="eyebrow">How it works</span>
          <h2 className="font-display mt-4 text-[clamp(1.8rem,3.4vw,2.5rem)] font-semibold leading-[1.1] tracking-[-0.03em]">Three steps, then you just push</h2>
          <p className="mt-3 text-[1.05rem] leading-relaxed text-muted">
            You need a GitHub repo with your site in it — or start from a template and Shipyard makes one for you.
          </p>
        </Reveal>
        <div className="mt-10 grid grid-cols-1 gap-5 md:grid-cols-2">
          {GUIDE.map((c, i) => (
            <ClipCard key={c.id} clip={c} n={i + 1} />
          ))}
          <ClipCard clip={CLIPS.fix} />
        </div>
        <div className="mt-8 flex flex-wrap gap-3">
          <a
            href="/"
            onClick={() => setTimeout(() => { scrollPageTo(0); document.getElementById('repo')?.focus({ preventScroll: true }) }, 30)}
            className="btn-primary px-4 py-2.5 text-[15px]"
          >
            Check my repo
          </a>
          <a href="/new" className="btn-secondary px-4 py-2.5 text-[15px]">
            Start from a template
          </a>
        </div>
      </div>
    </section>
  )
}
