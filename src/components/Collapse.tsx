import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { gsap, reduced } from '../lib/motion'

/**
 * Opens to its content's own height and closes back, its content fading with
 * it. While it closes it keeps showing what it showed when it was last open
 * (the parent has usually moved on by then), and opening it again mid-close
 * grows it from where it is.
 */
export function Collapse({ open, children, className = '' }: { open: boolean; children: ReactNode; className?: string }) {
  const box = useRef<HTMLDivElement>(null)
  const [shown, setShown] = useState(open)
  const kept = useRef(children)
  if (open) kept.current = children
  const isOpen = useRef(open)
  isOpen.current = open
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
    if (open) {
      // mid-close: carry on from the current height instead of snapping shut first
      // (getTweensOf, not isTweening: a close queued in this same frame hasn't ticked yet)
      const from = gsap.getTweensOf(el).length ? { height: el.offsetHeight, opacity: Number(gsap.getProperty(el, 'opacity')) } : { height: 0, opacity: 0 }
      gsap.fromTo(el, from, { height: 'auto', opacity: 1, duration: 0.45, ease: 'power3.out', overwrite: true, clearProps: 'height,opacity' })
    } else {
      gsap.to(el, { height: 0, opacity: 0, duration: 0.3, ease: 'power3.in', overwrite: true, onComplete: () => void (!isOpen.current && setShown(false)) })
    }
  }, [open, shown])
  if (!shown) return null
  return (
    <div ref={box} className={`overflow-hidden ${className}`}>
      {open ? children : kept.current}
    </div>
  )
}
