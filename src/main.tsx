import './oldLinks'
import './motionLink'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from '@tanstack/react-router'
import './index.css'
// a plain import, so the browser fetches the router and the frame with the page
// (an `await import()` here made them wait for this file first)
import { router, routeLinks } from './router'
import { startSmoothScroll } from './lib/smooth'
import { startMagnets, startReveals } from './lib/motion'

routeLinks()
startSmoothScroll()
// things rise into place as they appear; primary buttons lean toward the pointer
startReveals()
startMagnets()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
)
