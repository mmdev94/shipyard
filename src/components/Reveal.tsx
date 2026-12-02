import type { ReactNode } from 'react'

/**
 * Was a fade-up on scroll. Content now simply shows: nothing waits to appear,
 * so screenshots, link previews and fast scrolling never meet empty space.
 * Kept as a wrapper so the sections that use it keep their layout.
 */
export function Reveal({ children, className }: { children: ReactNode; className?: string; delay?: number }) {
  return <div className={className}>{children}</div>
}
