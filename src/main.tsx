import './oldLinks'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from '@tanstack/react-router'
import './index.css'
// a plain import, so the browser fetches the router and the frame with the page
// (an `await import()` here made them wait for this file first)
import { router, routeLinks } from './router'
import { startSmoothScroll } from './lib/smooth'

routeLinks()
startSmoothScroll()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
)
