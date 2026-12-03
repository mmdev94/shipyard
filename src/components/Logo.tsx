import { useEffect, useId, useRef } from 'react'
import { gsap, reduced } from '../lib/motion'

// Shipyard's mark: a split orb. The top half stays, the lower half has moved
// on: a site leaving GitHub and landing live. No text and no picture of a
// ship, so it holds up at 16 px. Kept apart from the ms.computer logo
// (Shipyard is a community tool, not an official product).
export function Mark({ className = 'h-8 w-8' }: { className?: string }) {
  const id = useId().replace(/:/g, '')
  return (
    <svg viewBox="0 0 32 32" className={`shrink-0 ${className}`} aria-hidden>
      <defs>
        <linearGradient id={`${id}a`} x1="3" y1="3" x2="24" y2="15" gradientUnits="userSpaceOnUse">
          <stop stopColor="#d8ccff" />
          <stop offset=".45" stopColor="#a78bfa" />
          <stop offset="1" stopColor="#7c5cff" />
        </linearGradient>
        <linearGradient id={`${id}b`} x1="8" y1="17" x2="29" y2="29" gradientUnits="userSpaceOnUse">
          <stop stopColor="#7c5cff" />
          <stop offset="1" stopColor="#4338ca" />
        </linearGradient>
        <clipPath id={`${id}t`}>
          <rect width="32" height="15" />
        </clipPath>
        <clipPath id={`${id}u`}>
          <rect y="17.4" width="32" height="14.6" />
        </clipPath>
      </defs>
      <g data-orb="top">
        <circle cx="14.3" cy="16" r="13" fill={`url(#${id}a)`} clipPath={`url(#${id}t)`} />
      </g>
      <g data-orb="bottom">
        <circle cx="17.7" cy="16" r="13" fill={`url(#${id}b)`} clipPath={`url(#${id}u)`} />
      </g>
    </svg>
  )
}

/**
 * The mark with its name. Pointing at it parts the two halves, which spring
 * back together; `pulse` (the page, in the menu) gives the lower half a small
 * push each time it changes.
 */
export function Logo({ light = false, tag = false, pulse }: { light?: boolean; tag?: boolean; pulse?: unknown }) {
  const box = useRef<HTMLSpanElement>(null)
  const halves = () => ({ top: box.current?.querySelector('[data-orb="top"]'), bottom: box.current?.querySelector('[data-orb="bottom"]') })
  const part = (open: boolean) => {
    if (reduced()) return
    const { top, bottom } = halves()
    if (!top || !bottom) return
    if (open) {
      gsap.to(top, { x: -1.6, y: -1.4, duration: 0.45, ease: 'power3.out', overwrite: true })
      gsap.to(bottom, { x: 2.2, y: 1.6, duration: 0.45, ease: 'power3.out', overwrite: true })
    } else {
      gsap.to([top, bottom], { x: 0, y: 0, duration: 0.9, ease: 'elastic.out(1, 0.4)', overwrite: true })
    }
  }
  const first = useRef(true)
  useEffect(() => {
    if (first.current || pulse === undefined || reduced()) return void (first.current = false)
    const { bottom } = halves()
    if (bottom) gsap.fromTo(bottom, { x: 0 }, { keyframes: [{ x: 4, duration: 0.18, ease: 'power2.out' }, { x: 0, duration: 0.8, ease: 'elastic.out(1, 0.35)' }], overwrite: 'auto' })
  }, [pulse])
  return (
    <span ref={box} className="flex items-center gap-2.5" onPointerEnter={() => part(true)} onPointerLeave={() => part(false)}>
      <Mark className="h-7 w-7 overflow-visible drop-shadow-[0_2px_8px_rgb(124_92_255/0.35)]" />
      <span className="leading-none">
        <span className={`block text-[17px] font-semibold tracking-[-0.02em] ${light ? 'text-white' : 'text-ink'}`}>Shipyard</span>
        {tag && <span className="mt-1 block text-[11px] text-muted">for ms.computer</span>}
      </span>
    </span>
  )
}
