import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { gsap, reduced } from '../lib/motion'

/** Opens to its content's own height and closes back, its content fading with it. */
export function Collapse({ open, children, className = '' }: { open: boolean; children: ReactNode; className?: string }) {
  const box = useRef<HTMLDivElement>(null)
  const [shown, setShown] = useState(open)
  const first = useRef(true)
  useEffect(() => {
    if (open) setShown(true)
  }, [open])
  useLayoutEffect(() => {
    const el = box.current
    const initial = first.current
    first.current = false
    if (!el) return
    if (reduced() || (initial && open)) {
      if (!open) setShown(false)
      return
    }
    if (open) gsap.fromTo(el, { height: 0, opacity: 0 }, { height: 'auto', opacity: 1, duration: 0.45, ease: 'power3.out', overwrite: true, clearProps: 'height,opacity' })
    else gsap.to(el, { height: 0, opacity: 0, duration: 0.3, ease: 'power3.in', overwrite: true, onComplete: () => setShown(false) })
  }, [open, shown])
  if (!shown) return null
  return (
    <div ref={box} className={`overflow-hidden ${className}`}>
      {children}
    </div>
  )
}
