// Imported first by main.tsx: modules run in import order, so this runs
// before the router (src/router.tsx) reads the address to make itself.
// An old "#/site/x" link (Discord posts, README buttons, deploy summaries)
// becomes the same page at its clean address.
import { fromHash } from './lib/route'

const old = fromHash(window.location.hash)
if (old) window.history.replaceState(window.history.state, '', old)
