// Likes on ms.computer sites — kept in Shipyard's own storage (shipyard-store),
// the same code "Add storage" gives other apps. One like per browser and site:
// the key is the site's address and the entry is signed by this browser.
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
// @ts-expect-error plain JavaScript: the library is copied into apps as is
import { openStore } from '../../shipyard-store/client.mjs'

export const STORE = { app: 'shipyard', collections: { likes: 'own' } } as const

/** Shipyard's own address in the showcase, whichever channel this is. */
export const SHIPYARD = 'shipyard-h0413.ms.computer'

export interface Item {
  key: string
  value: unknown
  at: number
  by: string
  mine: boolean
  id: string
}
export interface Store {
  me: string
  list(c: string): Item[]
  put(c: string, k: string, v: unknown): Promise<{ id: string; saved: Promise<{ replicas: number; queued?: boolean }> }>
  remove(c: string, k: string): Promise<{ id: string; saved: Promise<{ replicas: number; queued?: boolean }> }>
  subscribe(c: string, fn: (items: Item[]) => void): () => void
  status(): { online: boolean; replicas: string[]; pending: number; error: string | null }
  close(): void
}

/** Where the store answers: this site, when it's served with it. */
async function running(): Promise<boolean> {
  try {
    const r = await fetch('/_store/info', { cache: 'no-store' })
    return r.ok && ((await r.json()) as { app?: string }).app === STORE.app
  } catch {
    return false
  }
}

let users = 0
let opening: Promise<Store | null> | null = null

/** Opens the store while a component needs it: undefined while asking, null when this site runs without it. */
export function useStore(): Store | null | undefined {
  const [store, setStore] = useState<Store | null | undefined>(undefined)
  useEffect(() => {
    let here = true
    users++
    opening ??= running().then((yes) => (yes ? (openStore(STORE) as Promise<Store>) : null))
    const mine = opening
    mine.then((s) => here && setStore(s), () => here && setStore(null))
    return () => {
      here = false
      if (--users === 0) {
        opening = null
        void mine.then((s) => s?.close()).catch(() => {})
      }
    }
  }, [])
  return store
}

/** The address a like is for: the site's host. */
export function siteKey(url: string): string | null {
  try {
    const host = new URL(url).hostname
    return /^[a-z0-9-]+\.ms\.computer$/.test(host) ? host : null
  } catch {
    return null
  }
}

/** Counts per site, and which of them this browser liked. Anything that isn't a like is left out. */
export function tally(items: Pick<Item, 'key' | 'value' | 'mine'>[]): { count: Map<string, number>; mine: Set<string> } {
  const count = new Map<string, number>()
  const mine = new Set<string>()
  for (const i of items) {
    if (i.value !== 1) continue
    count.set(i.key, (count.get(i.key) ?? 0) + 1)
    if (i.mine) mine.add(i.key)
  }
  return { count, mine }
}

const NONE: Item[] = []
const lists = new WeakMap<Store, Item[]>()
export function useLikes(store: Store | null | undefined): Item[] {
  const subscribe = useCallback(
    (changed: () => void) =>
      store
        ? store.subscribe('likes', (items) => {
            lists.set(store, items)
            changed()
          })
        : () => {},
    [store],
  )
  return useSyncExternalStore(subscribe, () => (store && lists.get(store)) || NONE)
}
