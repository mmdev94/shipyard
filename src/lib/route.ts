import { useMemo } from 'react'
import { useRouterState } from '@tanstack/react-router'
import { placeOf } from './directory.ts'
import { isRef, isSite } from './talk.ts'
import { GLIDE_MS, scrollPageTo } from './smooth.ts'

// Clean paths, routed by TanStack Router (src/router.tsx). Old "#/…" links
// are turned into these before the router starts (fromHash).
//   /                       home (checker)
//   /check/owner/repo       home with that repo checked
//   /track/owner/repo       live deploy status
//   /rules                  what runs on ms.computer
//   /new[/template]         start a new site from a template
//   /sites                  dashboard of your deployed repos (needs a token)
//   /showcase               ms.computer sites listed with the ms-computer topic
//   /site/name-x1234[/m/ref]  a site's own page: the site, its chat and reactions
//   /move                   move a site from GitHub Pages, Netlify or Vercel
//   /storage                data for ms.computer apps: how Shipyard Store works
//   /proof[/site/x|/how]    why ms.computer, measured: speed, uptime, side by side (from Watchtower)
//   /deploy/owner/repo      "Deploy to Ms. Computer" button: copy a repo and deploy it
// A section of a page is the URL's own fragment: /proof/how#gaps.
export type Route =
  | { page: 'home'; repo?: string }
  | { page: 'track'; owner: string; repo: string }
  | { page: 'deploy'; owner: string; repo: string }
  | { page: 'rules' }
  | { page: 'new'; template?: string }
  | { page: 'sites' }
  | { page: 'showcase' }
  | { page: 'site'; site: string; message?: string }
  | { page: 'move' }
  | { page: 'store' }
  | { page: 'moderate' }
  | { page: 'proof' }
  | { page: 'proof-site'; slug: string }
  | { page: 'proof-how' }
  | { page: 'motion' }
  | { page: 'clip'; id: string }
  | { page: 'og' }
  | { page: 'notfound' }

const SEG = /^[A-Za-z0-9_.-]+$/

/** The page for a path ("/site/x"); also takes an old "#/site/x?section" link. */
export function parseRoute(path: string): Route {
  const parts = path.replace(/^#/, '').split(/[?#]/)[0].split('/').filter(Boolean).map(safeDecode)
  if (parts[0] === 'rules') return { page: 'rules' }
  if (parts[0] === 'new') return { page: 'new', template: parts[1] }
  if (parts[0] === 'sites') return { page: 'sites' }
  if (parts[0] === 'showcase') return { page: 'showcase' }
  if (parts[0] === 'site' && isSite(parts[1] ?? '')) return { page: 'site', site: parts[1], message: parts[2] === 'm' && isRef(parts[3] ?? '') ? parts[3] : undefined }
  if (parts[0] === 'move') return { page: 'move' }
  if (parts[0] === 'storage') return { page: 'store' }
  if (parts[0] === 'moderate') return { page: 'moderate' }
  if (parts[0] === 'motion') return { page: 'motion' }
  if (parts[0] === 'proof') {
    if (parts[1] === 'site' && /^[a-z0-9-]+$/.test(parts[2] ?? '')) return { page: 'proof-site', slug: parts[2] }
    if (parts[1] === 'how') return { page: 'proof-how' }
    return { page: 'proof' }
  }
  if (parts[0] === 'clip' && parts[1]) return { page: 'clip', id: parts[1] }
  if (parts[0] === 'og') return { page: 'og' }
  if (parts[0] === 'track' && SEG.test(parts[1] ?? '') && SEG.test(parts[2] ?? '')) {
    return { page: 'track', owner: parts[1], repo: parts[2] }
  }
  if (parts[0] === 'deploy' && SEG.test(parts[1] ?? '') && SEG.test(parts[2] ?? '')) {
    return { page: 'deploy', owner: parts[1], repo: parts[2] }
  }
  if (parts[0] === 'check' && parts.length >= 3) return { page: 'home', repo: parts.slice(1).join('/') }
  // the home page; a short /check/… and the old roadmap address land there too
  if (!parts.length || parts[0] === 'check' || parts[0] === 'roadmap') return { page: 'home' }
  // not a page: no menu link is "current" for it
  return { page: 'notfound' }
}

function safeDecode(s: string) {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

/**
 * An old hash link ("#/proof/how?gaps") as a clean path ("/proof/how#gaps"),
 * or null if the hash isn't one. Links like these are already out there: in
 * Discord posts, READMEs ("Deploy to Ms. Computer") and deploy summaries.
 */
export function fromHash(hash: string): string | null {
  if (!hash.startsWith('#/')) return null
  const [path, section] = hash.slice(1).split('?')
  return `${path || '/'}${section ? `#${section}` : ''}`
}

// The pages the visitor walked through, so "back" can return to where they
// came from (My sites, a check, a template) instead of always the home page.
const trail: string[] = []
function walked(path: string, action: string) {
  if (path === trail[trail.length - 1]) return
  if (action === 'BACK' || (action !== 'PUSH' && path === trail[trail.length - 2])) trail.pop()
  else if (action === 'REPLACE') trail[trail.length - 1] = path
  else trail.push(path)
  if (trail.length > 50) trail.shift()
}

// The router, once it's made: links and code outside React navigate through it.
type Nav = {
  navigate: (o: { href: string; replace?: boolean }) => Promise<void>
  history: { subscribe: (f: (a: { location: { pathname: string }; action: { type: string } }) => void) => () => void }
}
let nav: Nav | null = null
/** How in-app navigation happens once the curtain is wired (lib/curtain); the router's own until then. */
type Go = (href: string, opts?: { replace?: boolean }) => Promise<void>
let go: Go | null = null
export function attachRouter(r: Nav, through?: Go) {
  nav = r
  go = through ?? null
  trail.splice(0, trail.length, window.location.pathname)
  r.history.subscribe(({ location, action }) => {
    scrolling?.()
    walked(location.pathname, action.type)
  })
}

/** Goes to an in-app path ("/track/a/b"), with the page-change curtain when it's another page. */
export function navigateTo(path: string, opts: { replace?: boolean } = {}) {
  if (go) void go(path, opts)
  else if (nav) void nav.navigate({ href: path, replace: opts.replace })
  else window.location.assign(path)
}

/**
 * Which page a path shows, as far as switching pages goes: home and a check
 * (/check/…) are one page, so are a site and a message on it, and the
 * template picker with one template chosen. Moving within one gets no curtain.
 */
export function pageKey(path: string): string {
  const r = parseRoute(path)
  switch (r.page) {
    case 'site':
      return `site/${r.site}`
    case 'track':
    case 'deploy':
      return `${r.page}/${r.owner}/${r.repo}`
    case 'proof-site':
      return `proof-site/${r.slug}`
    default:
      return r.page
  }
}
export const samePage = (a: string, b: string) => pageKey(a) === pageKey(b)

// First parts of every path the app answers; anything else (files, /_store/…) isn't a page.
const PAGES = new Set(['', 'check', 'track', 'deploy', 'rules', 'new', 'sites', 'showcase', 'site', 'roadmap', 'move', 'storage', 'moderate', 'motion', 'proof', 'clip', 'og'])

/** Whether a same-site path is one of the app's pages (and not a file like /og.png). */
export function isAppPath(path: string): boolean {
  return PAGES.has(path.split('/')[1] ?? '')
}

/** The page the visitor is on now (for code outside React). */
export function currentRoute(): Route {
  return parseRoute(window.location.pathname)
}

/** The in-app page before this one, if the visitor came from one. */
export function previousPage(): { path: string; route: Route } | null {
  const path = trail[trail.length - 2]
  return path ? { path, route: parseRoute(path) } : null
}

export function backLabel(r: Route): string {
  switch (r.page) {
    case 'sites':
      return 'My sites'
    case 'showcase':
      return 'Showcase'
    case 'site':
      return placeOf(r.site).title
    case 'move':
      return 'Move my site'
    case 'moderate':
      return 'Moderation'
    case 'motion':
      return 'Motion'
    case 'store':
      return 'Storage'
    case 'proof':
      return 'Why ms.computer'
    case 'proof-site':
      return r.slug
    case 'proof-how':
      return 'How we measure'
    case 'clip':
    case 'og':
      return 'Shipyard'
    case 'new':
      return 'Templates'
    case 'rules':
      return 'Rules'
    case 'track':
      return `${r.repo} tracker`
    case 'deploy':
      return `Deploy ${r.repo}`
    case 'home':
      return r.repo ? `${r.repo.split('/')[1] ?? r.repo} check` : 'Shipyard'
    case 'notfound':
      return 'Not found'
  }
}

export function useRoute(): Route {
  const path = useRouterState({ select: (s) => s.location.pathname })
  return useMemo(() => parseRoute(path), [path])
}

/**
 * The page on screen: the router's location changes when a navigation
 * starts, but the old page stays up until the new one has loaded. The frame
 * picks home-or-page from this, so leaving home never shows an empty frame.
 */
export function useShownRoute(): Route {
  const path = useRouterState({ select: (s) => (s.resolvedLocation ?? s.location).pathname })
  return useMemo(() => parseRoute(path), [path])
}

export const href = {
  home: '/',
  check: (owner: string, repo: string, branch?: string) =>
    `/check/${owner}/${repo}${branch ? `/tree/${branch.split('/').map(encodeURIComponent).join('/')}` : ''}`,
  track: (owner: string, repo: string) => `/track/${owner}/${repo}`,
  deploy: (owner: string, repo: string) => `/deploy/${owner}/${repo}`,
  rules: '/rules',
  newSite: (template?: string) => `/new${template ? `/${template}` : ''}`,
  sites: '/sites',
  showcase: '/showcase',
  site: (site: string, message?: string) => `/site/${site}${message ? `/m/${message}` : ''}`,
  move: '/move',
  store: '/storage',
  moderate: '/moderate',
  proof: '/proof',
}

/**
 * Brings a section ("faq") into view under the sticky header, and keeps it
 * there for a moment while the page above it is still filling in (a new page's
 * data arriving pushes it down). Stops as soon as the visitor scrolls.
 * Returns a function that cancels it.
 */
let scrolling: (() => void) | null = null
export function scrollToSection(id: string, smooth: boolean): () => void {
  scrolling?.()
  let stop = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const quit = () => (stop = true)
  const events = ['wheel', 'touchstart', 'keydown'] as const
  events.forEach((e) => window.addEventListener(e, quit, { passive: true, once: true }))
  const started = Date.now()
  let seen = 0
  const look = () => {
    if (stop) return
    const el = document.getElementById(id)
    if (el) {
      const margin = parseFloat(getComputedStyle(el).scrollMarginTop) || 80
      const off = el.getBoundingClientRect().top - margin
      if (Math.abs(off) > 8) scrollPageTo(window.scrollY + off, smooth && seen === 0)
      seen++
    }
    if (Date.now() - started < 2500 + (smooth ? GLIDE_MS : 0)) timer = setTimeout(look, !el ? 100 : smooth && seen === 1 ? GLIDE_MS + 100 : 400)
  }
  const cancel = () => {
    stop = true
    clearTimeout(timer)
    events.forEach((e) => window.removeEventListener(e, quit))
    if (scrolling === cancel) scrolling = null
  }
  scrolling = cancel
  look()
  return cancel
}
