import { createRootRoute, createRoute, createRouter, Outlet, redirect } from '@tanstack/react-router'
import { lazyPage } from './lib/loadCode'
import { attachRouter, isAppPath, scrollToSection } from './lib/route'
import { scrollPageTo, stopGlide } from './lib/smooth'
import { go, startCurtain } from './lib/curtain'
import { isRef, isSite } from './lib/talk'
import { NotFound, PageLoading, Shell } from './App'
import { PageError } from './components/ChunkBoundary'

// Every page's code loads on demand. The router fetches it before it switches
// pages (on hover, or on click), so the old page stays up until the new one is
// ready, and a slow one shows a placeholder after 200 ms instead of a blank.
// A failed fetch is retried, and never remembered (lib/loadCode).
const page = lazyPage

const Track = page(() => import('./pages/Track'), 'Track')
const DeployCopy = page(() => import('./pages/DeployCopy'), 'DeployCopy')
const Rules = page(() => import('./pages/Rules'), 'Rules')
const NewSite = page(() => import('./pages/NewSite'), 'NewSite')
const Sites = page(() => import('./pages/Sites'), 'Sites')
const Showcase = page(() => import('./pages/Showcase'), 'Showcase')
const SiteRoom = page(() => import('./pages/SiteRoom'), 'SiteRoom')
const Moderate = page(() => import('./pages/Moderate'), 'Moderate')
const WatchNetwork = page(() => import('./pages/WatchNetwork'), 'Network')
const WatchSite = page(() => import('./pages/WatchSite'), 'SitePage')
const WatchHow = page(() => import('./pages/WatchHow'), 'How')
const Storage = page(() => import('./pages/Storage'), 'Storage')
const Move = page(() => import('./pages/Move'), 'Move')
const Motion = page(() => import('./pages/Motion'), 'Motion')
const ClipStage = page(() => import('./pages/ClipStage'), 'ClipStage')
const OgCard = page(() => import('./pages/ClipStage'), 'OgCard')

const SEG = /^[A-Za-z0-9_.-]+$/

const root = createRootRoute({
  component: Outlet,
  notFoundComponent: () => (
    <Shell>
      <NotFound />
    </Shell>
  ),
})

// bare pages for exporting the guide clips and the link-preview image
const clip = createRoute({
  getParentRoute: () => root,
  path: '/clip/$id',
  loader: () => ClipStage.preload(),
  component: function ClipRoute() {
    return <ClipStage id={clip.useParams().id} />
  },
})
const og = createRoute({ getParentRoute: () => root, path: '/og', loader: () => OgCard.preload(), component: () => <OgCard /> })

// everything else sits in the frame: banner, navigation, the page
const app = createRoute({ getParentRoute: () => root, id: 'app', component: Shell })

// the home page lives in the frame itself, so checking a repo doesn't rebuild it
const home = createRoute({ getParentRoute: () => app, path: '/', component: () => null })
const check = createRoute({ getParentRoute: () => app, path: '/check/$', component: () => null })

const track = createRoute({
  getParentRoute: () => app,
  path: '/track/$owner/$repo',
  loader: () => Track.preload(),
  component: function TrackRoute() {
    const { owner, repo } = track.useParams()
    return SEG.test(owner) && SEG.test(repo) ? <Track key={`${owner}/${repo}`} owner={owner} repo={repo} /> : <NotFound />
  },
})
const deploy = createRoute({
  getParentRoute: () => app,
  path: '/deploy/$owner/$repo',
  loader: () => DeployCopy.preload(),
  component: function DeployRoute() {
    const { owner, repo } = deploy.useParams()
    return SEG.test(owner) && SEG.test(repo) ? <DeployCopy key={`${owner}/${repo}`} owner={owner} repo={repo} /> : <NotFound />
  },
})
const rules = createRoute({ getParentRoute: () => app, path: '/rules', loader: () => Rules.preload(), component: () => <Rules /> })
const newSite = createRoute({ getParentRoute: () => app, path: '/new', loader: () => NewSite.preload(), component: () => <NewSite /> })
const newTemplate = createRoute({
  getParentRoute: () => app,
  path: '/new/$template',
  loader: () => NewSite.preload(),
  component: function NewTemplateRoute() {
    const { template } = newTemplate.useParams()
    return <NewSite key={template} initial={template} />
  },
})
const sites = createRoute({ getParentRoute: () => app, path: '/sites', loader: () => Sites.preload(), component: () => <Sites /> })
const showcase = createRoute({ getParentRoute: () => app, path: '/showcase', loader: () => Showcase.preload(), component: () => <Showcase /> })
const site = createRoute({
  getParentRoute: () => app,
  path: '/site/$site',
  loader: () => SiteRoom.preload(),
  component: function SiteRoute() {
    const name = site.useParams().site
    return isSite(name) ? <SiteRoom key={name} site={name} /> : <NotFound />
  },
})
const siteMessage = createRoute({
  getParentRoute: () => app,
  path: '/site/$site/m/$ref',
  loader: () => SiteRoom.preload(),
  component: function SiteMessageRoute() {
    const { site: name, ref } = siteMessage.useParams()
    return isSite(name) ? <SiteRoom key={name} site={name} message={isRef(ref) ? ref : undefined} /> : <NotFound />
  },
})
const moderate = createRoute({ getParentRoute: () => app, path: '/moderate', loader: () => Moderate.preload(), component: () => <Moderate /> })
// the roadmap page is gone; links to it land on the home page
const roadmap = createRoute({ getParentRoute: () => app, path: '/roadmap', beforeLoad: () => { throw redirect({ to: '/', replace: true }) } })
const motion = createRoute({ getParentRoute: () => app, path: '/motion', loader: () => Motion.preload(), component: () => <Motion /> })
const move = createRoute({ getParentRoute: () => app, path: '/move', loader: () => Move.preload(), component: () => <Move /> })
const storage = createRoute({ getParentRoute: () => app, path: '/storage', loader: () => Storage.preload(), component: () => <Storage /> })
const proof = createRoute({ getParentRoute: () => app, path: '/proof', loader: () => WatchNetwork.preload(), component: () => <WatchNetwork /> })
const proofSite = createRoute({
  getParentRoute: () => app,
  path: '/proof/site/$slug',
  loader: () => WatchSite.preload(),
  component: function ProofSiteRoute() {
    const { slug } = proofSite.useParams()
    return /^[a-z0-9-]+$/.test(slug) ? <WatchSite key={slug} slug={slug} /> : <NotFound />
  },
})
const proofHow = createRoute({ getParentRoute: () => app, path: '/proof/how', loader: () => WatchHow.preload(), component: () => <WatchHow /> })

const tree = root.addChildren([
  clip,
  og,
  app.addChildren([home, check, track, deploy, rules, newSite, newTemplate, sites, showcase, site, siteMessage, moderate, motion, roadmap, move, storage, proof, proofSite, proofHow]),
])

export const router = createRouter({
  routeTree: tree,
  scrollRestoration: true,
  defaultPreload: 'intent',
  defaultPreloadDelay: 50,
  // page code is fetched once and kept; there's no other data in the loaders
  defaultPreloadStaleTime: Infinity,
  defaultStaleTime: Infinity,
  defaultPendingMs: 200,
  defaultPendingMinMs: 250,
  defaultPendingComponent: PageLoading,
  defaultErrorComponent: ({ error }) => <PageError error={error} />,
  // the frame scrolls to sections itself, once a page's content is in
  defaultHashScrollIntoView: false,
  // no browser cross-fade: a new page's title and blocks rise in (lib/motion)
  defaultViewTransition: false,
})

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}

// in-app navigation goes through the page-change curtain (lib/curtain)
attachRouter(router, go)
startCurtain(router as never)
// a glide still going would fight the new page's scroll position
router.subscribe('onBeforeNavigate', stopGlide)

/**
 * Plain links (<a href="/showcase">) work like the router's own: a click
 * switches pages without reloading, and pointing at one starts loading it.
 * Links to files, other sites, new tabs or with a modifier key are left alone.
 */
export function routeLinks() {
  const inApp = (e: Event): HTMLAnchorElement | null => {
    const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
    if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download')) return null
    if (a.origin !== window.location.origin || !isAppPath(a.pathname)) return null
    return a
  }
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    const a = inApp(e)
    if (!a) return
    e.preventDefault()
    const here = window.location
    // the page you're on: a link to it (or to one of its sections) just scrolls
    if (a.pathname === here.pathname && a.search === here.search && a.hash === here.hash) {
      if (a.hash) scrollToSection(decodeURIComponent(a.hash.slice(1)), true)
      else scrollPageTo(0)
      return
    }
    void go(a.pathname + a.search + a.hash)
  })
  let last = ''
  const preload = (e: Event) => {
    const a = inApp(e)
    if (!a || a.pathname === last || a.pathname === window.location.pathname) return
    last = a.pathname
    router.preloadRoute({ href: a.pathname } as never).catch(() => {})
  }
  document.addEventListener('mouseover', preload, { passive: true })
  document.addEventListener('focusin', preload)
  document.addEventListener('touchstart', preload, { passive: true })
  preloadPages()
}

/** The pages the menu and the footer link to, most visited first. */
const MENU_PAGES = ['/showcase', '/new', '/sites', '/proof', '/rules', '/storage', '/move', '/motion']

/**
 * Once the first page is in and the browser has nothing else to do, the code
 * of the menu's pages is fetched, one after another, so a click later doesn't
 * hold the curtain while it downloads. Not on a connection that asks to save
 * data, or a slow one.
 */
function preloadPages() {
  const net = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection
  if (net?.saveData || /2g$/.test(net?.effectiveType ?? '')) return
  const idle = (fn: () => void) => ('requestIdleCallback' in window ? window.requestIdleCallback(fn, { timeout: 2000 }) : setTimeout(fn, 1000))
  const queue = [...MENU_PAGES]
  const next = () => {
    const path = queue.shift()
    if (path) void router.preloadRoute({ href: path } as never).catch(() => {}).finally(() => idle(next))
  }
  if (document.readyState === 'complete') idle(next)
  else window.addEventListener('load', () => idle(next), { once: true })
}
