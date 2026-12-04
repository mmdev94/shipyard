// Whether the site animates. By default it follows the system setting
// ("reduce motion": on Windows, Settings → Accessibility → Visual effects →
// Animation effects). Anyone can choose On or Off for this browser instead:
// someone whose system has animations off only to save power can still see
// them, and anyone can switch them off here. The choice is kept in this
// browser only; html[data-motion-pref] lets CSS follow it too.

export type MotionPref = 'system' | 'on' | 'off'
const KEY = 'shipyard:motion'

export function motionPref(): MotionPref {
  try {
    const v = localStorage.getItem(KEY)
    return v === 'on' || v === 'off' ? v : 'system'
  } catch {
    return 'system'
  }
}

/** What the system asks for, whatever was chosen here. */
export const systemReduced = () => typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)

/** Whether to keep still: chosen Off, or following a system that asks for less motion. */
export function reduced(): boolean {
  const p = motionPref()
  return p === 'off' || (p === 'system' && systemReduced())
}

/** Marks the page so the stylesheet follows the choice as well. */
export function applyMotionPref() {
  if (typeof document !== 'undefined') document.documentElement.dataset.motionPref = motionPref()
}

/** Keeps a choice for this browser. The page reloads, so every part starts again under it. */
export function setMotionPref(p: MotionPref, reload = true) {
  try {
    if (p === 'system') localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, p)
  } catch {
    /* storage blocked: the choice lasts for this page only */
  }
  applyMotionPref()
  if (reload) window.location.reload()
}

/** A link with ?motion=on (or off, or system) sets the choice, then the address is tidied. */
export function motionFromLink() {
  const url = new URL(window.location.href)
  const v = url.searchParams.get('motion')
  if (v !== 'on' && v !== 'off' && v !== 'system') return
  setMotionPref(v, false)
  url.searchParams.delete('motion')
  window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash)
}
