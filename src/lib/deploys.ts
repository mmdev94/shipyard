// Deploys people chose to list — kept in Shipyard's own storage (shipyard-store),
// the same code "Add storage" gives other apps. An entry only names a deploy
// (repo + GitHub deployment id); whether it's real is asked of GitHub by each
// reader's browser. So it doesn't matter who sent it, or how many times: a
// made-up deploy fails the check, and a real one counts once.
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
// @ts-expect-error plain JavaScript: the library is copied into apps as is
import { openStore } from '../../shipyard-store/client.mjs'
import { GitHubError } from './checker/index.ts'
import { STORE_APP } from './storeCheck.ts'
import { COLLECTIONS } from './talk.ts'

/** exportable: people can take their ID to another device (the chat's ID code). */
export const STORE = { app: STORE_APP, collections: { deploys: 'own', ...COLLECTIONS }, exportable: true, passing: ['here'] }

export interface Item {
  key: string
  value: unknown
  at: number
  by: string
  mine: boolean
  id: string
  /** how many replicas confirmed it; only for what this page wrote */
  saved?: number
}
export interface Store {
  me: string
  list(c: string): Item[]
  put(c: string, k: string, v: unknown): Promise<{ id: string; saved: Promise<{ replicas: number; queued?: boolean }> }>
  remove(c: string, k: string): Promise<{ id: string; saved: Promise<{ replicas: number; queued?: boolean }> }>
  subscribe(c: string, fn: (items: Item[]) => void): () => void
  status(): { online: boolean; replicas: string[]; pending: number; error: string | null }
  onStatus(fn: (s: { online: boolean; replicas: string[]; pending: number; error: string | null }) => void): () => void
  moderate(c: string, owner: string, k: string): Promise<{ id: string; saved: Promise<{ replicas: number; queued?: boolean }> }>
  exportKey(): Promise<string>
  importKey(code: string): Promise<string>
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
/** What `opening` gave, once it has: a page that mounts later gets it straight away. */
let opened: Store | null | undefined
let closing: ReturnType<typeof setTimeout> | undefined
/** How long the store stays open after the last page using it leaves: the next page usually wants it too. */
const LINGER_MS = 15_000

/** Opens the store while a component needs it: undefined while asking, null when this site runs without it. */
export function useStore(): Store | null | undefined {
  const [store, setStore] = useState<Store | null | undefined>(() => (opening ? opened : undefined))
  useEffect(() => {
    let here = true
    users++
    clearTimeout(closing)
    opening ??= running().then((yes) => (yes ? (openStore(STORE) as Promise<Store>) : null))
    const mine = opening
    mine.then(
      (s) => {
        if (opening === mine) opened = s
        if (here) setStore(s)
      },
      () => here && setStore(null),
    )
    return () => {
      here = false
      if (--users > 0) return
      // switching pages unmounts one page before the next mounts: keep the
      // connection (and the rows it holds) for a moment rather than reopening it
      closing = setTimeout(() => {
        if (users > 0 || opening !== mine) return
        opening = null
        opened = undefined
        void mine.then((s) => s?.close()).catch(() => {})
      }, LINGER_MS)
    }
  }, [])
  return store
}

export interface Listed {
  owner: string
  repo: string
  /** GitHub's deployment id */
  id: number
  at: number
  mine: boolean
}

const REPO = /^([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9_.-]{1,100})$/
export const keyOf = (id: number) => String(id)

/** The listed deploys, newest first, each once however many browsers sent it. Anything malformed is left out. */
export function listed(items: Pick<Item, 'key' | 'value' | 'at' | 'mine'>[]): Listed[] {
  const out = new Map<string, Listed>()
  for (const i of items) {
    const r = (i.value as { r?: unknown } | null)?.r // anyone can store anything
    const m = typeof r === 'string' ? REPO.exec(r) : null
    if (!m || !/^[1-9]\d{0,14}$/.test(i.key)) continue
    const k = `${m[1]}/${m[2]}#${i.key}`.toLowerCase()
    const had = out.get(k)
    // the earliest time stands, so sending it again doesn't move it up
    out.set(k, { owner: m[1], repo: m[2], id: Number(i.key), at: Math.min(i.at, had?.at ?? Infinity), mine: i.mine || Boolean(had?.mine) })
  }
  return [...out.values()].sort((a, b) => b.at - a.at)
}

/** The newest of each repo, passing over the ones GitHub refused — a made-up id can't stand in for a real deploy. */
export function perRepo(list: Listed[], refused: (l: Listed) => boolean = () => false): Listed[] {
  const out = new Map<string, Listed>()
  for (const l of list) {
    const k = `${l.owner}/${l.repo}`.toLowerCase()
    if (!out.has(k) && !refused(l)) out.set(k, l)
  }
  return [...out.values()]
}

export type Verdict =
  | { ok: true; sha: string; when: string; dep: string; url: string | null; run: string | null; channel: string | null }
  | { ok: false; why: string }

interface GhDeployment {
  sha: string
  environment: string
  created_at: string
  description: string | null
  payload: { ms_computer_deployment?: string } | string | null
  creator: { login: string; type: string } | null
}

/** What GitHub's record has to say for it to count as a Shipyard deploy. */
export function judge(d: GhDeployment, statuses: { environment_url?: string; log_url?: string }[]): Verdict {
  const env = /^ms-computer(?:-([a-z0-9-]+))?$/.exec(d.environment)
  if (!env || env[1] === 'preview') return { ok: false, why: 'GitHub has this as a deployment of something else.' }
  const dep = typeof d.payload === 'object' && d.payload ? d.payload.ms_computer_deployment : undefined
  if (!/^dep_[0-9a-f]+$/.test(dep ?? '')) return { ok: false, why: 'GitHub’s record has no ms.computer deployment.' }
  // Only the repo's own workflow runs act as this user; a personal token can't.
  if (d.creator?.login !== 'github-actions[bot]') return { ok: false, why: 'It wasn’t recorded by a GitHub Actions run.' }
  const url = statuses.map((s) => s.environment_url ?? '').find((u) => /^https:\/\/[a-z0-9-]+\.ms\.computer\/?$/.test(u))
  const run = statuses.map((s) => s.log_url ?? '').find((u) => u.startsWith('https://github.com/'))
  return { ok: true, sha: d.sha, when: d.created_at, dep: dep!, url: url ?? null, run: run ?? null, channel: env[1] ?? null }
}

type Get = <T>(path: string) => Promise<T>
/** Asks GitHub about one deploy. Throws when GitHub couldn't be asked (its hourly limit, no network). */
export async function checkDeploy(l: Pick<Listed, 'owner' | 'repo' | 'id'>, get: Get): Promise<Verdict> {
  const base = `/repos/${l.owner}/${l.repo}/deployments/${l.id}`
  try {
    const [d, s] = await Promise.all([get<GhDeployment>(base), get<{ environment_url?: string; log_url?: string }[]>(`${base}/statuses?per_page=30`)])
    return judge(d, s)
  } catch (e) {
    if (e instanceof GitHubError && e.status === 404) return { ok: false, why: 'GitHub has no such public deployment.' }
    throw e
  }
}

/** Without the visitor's token: what everyone else would see. A private repo's deploy is refused here. */
export const anonymousGet: Get = async (path) => {
  const r = await fetch(`https://api.github.com${path}`, { headers: { Accept: 'application/vnd.github+json' }, cache: 'no-cache' })
  if (!r.ok) throw new GitHubError(r.status === 404 ? 'not found' : r.status === 403 || r.status === 429 ? 'GitHub’s hourly limit is used up; try again later' : `GitHub answered ${r.status}`, r.status)
  return (await r.json()) as never
}

// A confirmed deploy stays one: remembered in this browser, to spare GitHub's limit.
const memo = new Map<string, Verdict>()
const memoKey = (l: Pick<Listed, 'owner' | 'repo' | 'id'>) => `shipyard:deploy:${l.owner}/${l.repo}/${l.id}`.toLowerCase()
export function remembered(l: Pick<Listed, 'owner' | 'repo' | 'id'>): Verdict | null {
  const k = memoKey(l)
  if (memo.has(k)) return memo.get(k)!
  try {
    const v = JSON.parse(localStorage.getItem(k) ?? 'null') as Verdict | null
    if (v?.ok === true) {
      memo.set(k, v)
      return v
    }
  } catch {
    /* no storage */
  }
  return null
}
export function remember(l: Pick<Listed, 'owner' | 'repo' | 'id'>, v: Verdict) {
  memo.set(memoKey(l), v)
  if (!v.ok) return
  try {
    localStorage.setItem(memoKey(l), JSON.stringify(v))
  } catch {
    /* no storage */
  }
}

const NONE: Item[] = []
const lists = new WeakMap<Store, Map<string, Item[]>>()
/** A collection, kept up to date. */
export function useRows(store: Store | null | undefined, collection: string): Item[] {
  const subscribe = useCallback(
    (changed: () => void) =>
      store
        ? store.subscribe(collection, (items) => {
            if (!lists.has(store)) lists.set(store, new Map())
            lists.get(store)!.set(collection, items)
            changed()
          })
        : () => {},
    [store, collection],
  )
  return useSyncExternalStore(subscribe, () => (store && lists.get(store)?.get(collection)) || NONE)
}
export const useListed = (store: Store | null | undefined) => useRows(store, 'deploys')
