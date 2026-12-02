import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from '@tanstack/react-router'
import './index.css'
import { fromHash } from './lib/route'

// an old "#/site/x" link (Discord posts, README buttons, deploy summaries): the same page at its clean address
const old = fromHash(window.location.hash)
if (old) window.history.replaceState(window.history.state, '', old)

const { router, routeLinks } = await import('./router')
routeLinks()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
)
