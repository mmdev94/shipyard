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
          <span data-pop className="t-index grid h-7 w-7 shrink-0 place-items-center rounded-full bg-accent text-white">{n}</span>
        ) : (
          <span className="t-label grid h-7 w-7 shrink-0 place-items-center rounded-full border border-accent text-accent">?</span>
        )}
        <span>
          <span className="t-title block text-ink">{clip.title}</span>
          <span className="t-small block text-muted">{clip.caption}</span>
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
          <h2 className="t-h2 mt-4">Three steps, then you just push</h2>
          <p className="t-lead mt-3 text-muted">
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
            className="btn-primary t-button-lg px-4 py-2.5"
          >
            Check my repo
          </a>
          <a href="/new" className="btn-secondary t-button-lg px-4 py-2.5">
            Start from a template
          </a>
        </div>
      </div>
    </section>
  )
}
