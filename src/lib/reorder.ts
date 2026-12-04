import { useLayoutEffect, useRef, type RefObject } from 'react'
import { Flip } from 'gsap/Flip'
import { gsap, reduced, risen } from './motion'

gsap.registerPlugin(Flip)

/**
 * When a list's order changes (a search, a new sort, data arriving), its cards
 * glide to their new places instead of jumping. `order` is a string that
 * changes with the order (the cards' keys joined). Called while rendering: it
 * notes where the cards are before React moves them, then animates from there.
 */
export function useReorderGlide(grid: RefObject<HTMLElement | null>, order: string, cards = ':scope > article') {
  const was = useRef({ order, state: null as Flip.FlipState | null })
  if (was.current.order !== order && grid.current && !reduced()) {
    // only cards that have finished rising into view: one still waiting (or
    // mid-rise, or so new the reveal engine hasn't taken it in yet) would have
    // the reveal's inline opacity and transform recorded by Flip and put back
    // when it ends, leaving it invisible. Those just take their new place, and
    // rise when they come into view.
    const settled = [...grid.current.querySelectorAll<HTMLElement>(cards)].filter(risen)
    was.current.state = settled.length ? Flip.getState(settled) : null
    // getState ends a glide still running, which takes "flipping" off; keep
    // the CSS transform transition off until the new glide has measured them
    for (const a of settled) a.classList.add('flipping')
  }
  useLayoutEffect(() => {
    const state = was.current.state
    was.current = { order, state: null }
    if (!state) return
    // "flipping" turns off the cards' CSS transform transition, which would fight the glide
    Flip.from(state, { duration: 0.65, ease: 'expo.inOut', stagger: { amount: 0.15 }, absolute: false, simple: true, prune: true, toggleClass: 'flipping' })
  }, [order])
}
