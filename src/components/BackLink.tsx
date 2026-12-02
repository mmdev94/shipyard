import type { MouseEvent } from 'react'
import { backLabel, previousPage } from '../lib/route'

/** "← My sites", "← blog check"… — goes back to the page the visitor came from, or home. */
export function BackLink() {
  const prev = previousPage()
  // straight from a link or the menu: the navigation is the way around, not a "← Shipyard"
  if (!prev) return null
  const onClick = (e: MouseEvent) => {
    e.preventDefault()
    window.history.back()
  }
  return (
    <a href={prev.path} onClick={onClick} className="text-sm text-muted hover:text-ink">
      ← {backLabel(prev.route)}
    </a>
  )
}
