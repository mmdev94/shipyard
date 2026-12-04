import { Component, useEffect, type ReactNode } from 'react'
import { ReportLink } from './Report'

// Every deploy replaces the site's files, so a tab opened before a deploy can
// ask for a page's code that no longer exists. Reloading once picks up the new
// version; anything else gets a message instead of a blank page.
const RELOADED = 'shipyard:chunk-reload'

export const isChunkError = (e: unknown) =>
  /dynamically imported module|Importing a module script failed|error loading dynamically imported|Failed to fetch dynamically|ChunkLoadError/i.test(String((e as Error)?.message ?? e))

/** Reload once (per minute) for a missing chunk; false if that was already tried. */
export function reloadForNewVersion(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOADED) ?? 0)
    if (Date.now() - last < 60_000) return false
    sessionStorage.setItem(RELOADED, String(Date.now()))
  } catch {
    /* storage blocked: still worth one reload */
  }
  window.location.reload()
  return true
}

/**
 * Catches a page that fails to render. `resetKey` (the page) clears the error
 * when the visitor moves on, without remounting the page underneath: a key
 * change would mount the new page twice (once before the frame's route caught
 * up, once after), losing anything it reads once, like a shared idea's draft.
 */
export class ChunkBoundary extends Component<{ children: ReactNode; resetKey?: string }, { error: unknown }> {
  state: { error: unknown } = { error: null }

  static getDerivedStateFromError(error: unknown) {
    return { error }
  }

  componentDidUpdate(prev: { resetKey?: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null })
  }

  componentDidCatch(error: unknown) {
    if (isChunkError(error)) reloadForNewVersion()
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children
    return <PageError error={error} />
  }
}

/** A page that failed: a deploy replaced its code (reload once), or a real error. */
export function PageError({ error }: { error: unknown }) {
  const chunk = isChunkError(error)
  useEffect(() => {
    if (chunk) reloadForNewVersion()
  }, [chunk])
  const message = String((error as Error)?.message ?? error)
  return (
    <section className="px-5 pb-20 pt-10 md:px-8 md:pb-24 md:pt-14" role="alert">
      <div className="mx-auto max-w-shell">
        <h1 className="page-title">
          {chunk ? 'This page didn’t load.' : 'This page hit an error.'}
        </h1>
        <p className="t-lead mt-3 max-w-[60ch] text-muted">
          {chunk ? 'Its code couldn’t be fetched: a new version went live, or the connection dropped for a moment. Reload to try again.' : 'Reloading usually helps. If it keeps happening, please report it.'}
        </p>
        <div className="mt-6 flex flex-wrap items-center gap-4">
          <button type="button" onClick={() => window.location.reload()} className="t-button-lg rounded-lg border border-accent bg-accent px-5 py-3 text-white hover:bg-accentHover">
            Reload
          </button>
          {!chunk && <ReportLink preset={{ error: message.slice(0, 300) }} />}
        </div>
      </div>
    </section>
  )
}
