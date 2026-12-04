import { useEffect, useRef } from 'react'
import { reduced } from '../lib/motion'

const TEXT =
  'Shipyard turns a GitHub repo into a live ms.computer site. It checks every rule before you deploy, puts each push live at the same address, and keeps your app’s data across updates. No account, and no server of ours in between.'

/**
 * One sentence, lit word by word as you scroll through it: the words start in
 * the quiet grey (still readable) and turn to full ink as the reading line
 * passes them. Static for people who prefer less motion.
 */
export function Statement() {
  const box = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const words = [...el.querySelectorAll<HTMLElement>('[data-w]')]
    if (reduced()) {
      for (const w of words) w.dataset.on = ''
      return
    }
    let raf = 0
    let lit = -1
    const paint = () => {
      const r = el.getBoundingClientRect()
      // starts as its top reaches 85% down the screen, done as its bottom passes 45%
      const start = window.innerHeight * 0.85
      const end = window.innerHeight * 0.45
      const p = Math.min(1, Math.max(0, (start - r.top) / (start - end + r.height)))
      const n = Math.round(p * words.length)
      if (n === lit) return
      lit = n
      words.forEach((w, i) => (i < n ? (w.dataset.on = '') : delete w.dataset.on))
    }
    const onScroll = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(paint)
    }
    // only while it's on screen
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) {
        window.addEventListener('scroll', onScroll, { passive: true })
        onScroll()
      } else window.removeEventListener('scroll', onScroll)
    })
    io.observe(el)
    return () => {
      io.disconnect()
      cancelAnimationFrame(raf)
      window.removeEventListener('scroll', onScroll)
    }
  }, [])
  return (
    <section className="px-5 py-20 md:px-8 md:py-28" data-no-reveal>
      <div className="mx-auto max-w-shell">
        <p className="t-eyebrow eyebrow">In one sentence</p>
        <p ref={box} className="statement t-quote mt-6 max-w-[26em]">
          {TEXT.split(' ').map((w, i) => (
            <span key={i} data-w>
              {w}{' '}
            </span>
          ))}
        </p>
      </div>
    </section>
  )
}
