import { createElement, type ComponentType } from 'react'

// Every page's code is its own file, fetched when the visitor first goes
// there. On ms.computer a fetch now and then answers 503 for a moment (a
// deploy rolling out, a replica restarting), so a failed fetch is tried again
// before giving up, and a failure is never remembered: the next visit fetches
// afresh. (The router's own lazy loader kept the error, so one failed hover
// broke that page until a full reload.)

/** A page's code that couldn't be fetched; ChunkBoundary reloads once for it. */
export class ChunkLoadError extends Error {
  name = 'ChunkLoadError'
  constructor(cause: unknown) {
    super(`ChunkLoadError: couldn't load this page's code (${String((cause as Error)?.message ?? cause)})`)
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// The browser remembers a module that failed to download for as long as the
// page is open, so importing it again just repeats the failure. Asking for the
// same file under a fresh address (?retry=1) makes it fetch again. Chrome and
// Firefox name the file in the error; elsewhere ChunkBoundary reloads once.
const fileIn = (e: unknown) => /(https?:\/\/[^\s'"]+?\.js)\b/.exec(String((e as Error)?.message ?? ''))?.[1] ?? null

/** Imports a module, trying again after 0.6 s and 1.8 s; the export must be there. */
export async function importWithRetry<M, K extends keyof M>(load: () => Promise<M>, name: K): Promise<NonNullable<M[K]>> {
  let last: unknown = null
  let file: string | null = null
  for (const [n, wait] of [0, 600, 1800].entries()) {
    if (wait) await sleep(wait)
    try {
      const m = n > 0 && file ? ((await import(/* @vite-ignore */ `${file}?retry=${n}`)) as M) : await load()
      // (undefined when the bundler's preload step failed and was told to carry on)
      const got = m?.[name]
      if (got) return got as NonNullable<M[K]>
      last = new Error(`${String(name)} missing`)
    } catch (e) {
      last = e
      file ??= fileIn(e)
    }
  }
  throw new ChunkLoadError(last)
}

/**
 * A component whose code is fetched on demand. `preload()` fetches it (the
 * router calls it on hover and before switching pages); once it's in, the
 * component renders straight away.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyPage<M extends { [k in K]: ComponentType<any> }, K extends keyof M & string>(load: () => Promise<M>, name: K): M[K] & { preload: () => Promise<void> } {
  let comp: ComponentType<Record<string, unknown>> | undefined
  let pending: Promise<void> | undefined
  const preload = (): Promise<void> => {
    if (comp) return Promise.resolve()
    pending ??= importWithRetry(load, name)
      .then((c) => {
        comp = c as ComponentType<Record<string, unknown>>
      })
      .finally(() => {
        pending = undefined
      })
    return pending
  }
  function Lazy(props: Record<string, unknown>) {
    // normally loaded already (the route's loader waits for it); if not, suspend until it is
    if (!comp) throw preload()
    return createElement(comp, props)
  }
  return Object.assign(Lazy, { preload }) as unknown as M[K] & { preload: () => Promise<void> }
}
