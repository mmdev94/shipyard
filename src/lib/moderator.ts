// The moderators' side of the chat: a code of their own, apart from any chat
// name. Its public half is listed in store.config.json ("admins"); the code
// itself stays with the team. Signed in, it lives in this tab's memory only:
// a refresh signs out, like a password that isn't saved.
import { useSyncExternalStore } from 'react'
// @ts-expect-error plain JavaScript: the library is copied into apps as is
import { memoryBackend, openStore } from '../../shipyard-store/client.mjs'
import { STORE, type Store } from './deploys.ts'
import { idOfPerson } from './talk.ts'

export interface Moderator {
  key: string
  id: string
  store: Store
}

let current: Moderator | null = null
const subs = new Set<() => void>()
const set = (m: Moderator | null) => {
  current?.store.close()
  current = m
  subs.forEach((f) => f())
}
export const useModerator = () => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => current)
export const signOutModerator = () => set(null)

/** The keys this site lets remove things: what most replicas say. */
export async function moderatorKeys(base = '/_store'): Promise<string[]> {
  const votes = new Map<string, number>()
  await Promise.all(
    [1, 2, 3, 4].map(() =>
      fetch(`${base}/info`, { cache: 'no-store' })
        .then((r) => r.json())
        .then((x: { admins?: unknown }) => {
          const k = JSON.stringify(Array.isArray(x.admins) ? x.admins.filter((a) => typeof a === 'string') : [])
          votes.set(k, (votes.get(k) ?? 0) + 1)
        })
        .catch(() => {}),
    ),
  )
  const best = [...votes].sort((a, b) => b[1] - a[1])[0]
  if (!best) throw new Error('the site’s storage didn’t answer; try again in a moment')
  return JSON.parse(best[0]) as string[]
}

export async function signInModerator(code: string): Promise<Moderator> {
  const backend = memoryBackend()
  const probe = (await openStore({ ...STORE, backend, live: false })) as Store
  let key: string
  try {
    key = await probe.importKey(code)
  } finally {
    probe.close()
  }
  if (!(await moderatorKeys()).includes(key)) throw new Error('that code works, but it isn’t one of this site’s moderator codes')
  const store = (await openStore({ ...STORE, backend, live: false })) as Store
  const m = { key, id: idOfPerson(key), store }
  set(m)
  return m
}

/** A new code, made in this browser. Only its public half needs to go anywhere. */
export async function newModeratorCode(): Promise<{ code: string; key: string; id: string }> {
  const s = (await openStore({ ...STORE, backend: memoryBackend(), live: false })) as Store
  try {
    return { code: await s.exportKey(), key: s.me, id: idOfPerson(s.me) }
  } finally {
    s.close()
  }
}
