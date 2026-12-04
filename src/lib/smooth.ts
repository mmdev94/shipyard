import type Lenis from 'lenis'
import 'lenis/dist/lenis.css'
import { reduced } from './motionPref'

// Smooth scrolling for the whole page: the mouse wheel glides instead of
// jumping, and in-page jumps (to a #section, back to the top) ease there.
// Touch screens keep their own scrolling, and people who ask their system for
// less motion get plain scrolling everywhere.
let lenis: Lenis | null = null
const easeOut = (t: number) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t))

// Loaded after the first paint, so it never slows the page down; until then
// scrolling is the browser's own.
export function startSmoothScroll() {
  if (reduced()) return
  const go = () =>
    import('lenis')
      .then(({ default: L }) => {
        if (lenis) return
        lenis = new L({
          autoRaf: true,
          lerp: 0.1,
          smoothWheel: true,
          // boxes that scroll on their own (chat, logs, menus) keep the wheel
          allowNestedScroll: true,
        })
      })
      .catch(() => {})
  if ('requestIdleCallback' in window) window.requestIdleCallback(() => void go(), { timeout: 1500 })
  else setTimeout(() => void go(), 600)
}

/** Scrolls the page to `y`: eased, or straight there. */
export function scrollPageTo(y: number, smooth = true) {
  if (lenis) {
    // measured now: Lenis re-measures a page a moment after it changes, and
    // would stop at the old page's end (a new page's #section, mid-curtain)
    lenis.resize()
    lenis.scrollTo(y, { immediate: !smooth, duration: 1.05, easing: easeOut, force: true })
  } else window.scrollTo({ top: y, behavior: smooth && !reduced() ? 'smooth' : 'auto' })
}

/** How long an eased jump takes, so code that checks on it afterwards can wait. */
export const GLIDE_MS = 1100

/** Ends a glide in progress: a new page is about to set the scroll itself. */
export function stopGlide() {
  if (!lenis) return
  lenis.stop()
  lenis.start()
}
