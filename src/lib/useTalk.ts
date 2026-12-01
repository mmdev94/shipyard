import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { useRows, type Store } from './deploys.ts'
import { BEAT_MS, hereFrom, newId, peopleFrom, reactionsFrom, roomsFrom, tidy, toggled, type Message, type Row } from './talk.ts'

// ── this browser's own settings: whom to hide, what's been read ──────────────

function pref<T>(key: string, empty: T) {
  const name = `shipyard:talk:${key}`
  const subs = new Set<() => void>()
  let value: T | undefined
  const read = (): T => {
    if (value !== undefined) return value
    try {
      value = (JSON.parse(localStorage.getItem(name) ?? 'null') as T) ?? empty
    } catch {
      value = empty
    }
    return value
  }
  const write = (v: T) => {
    value = v
    try {
      localStorage.setItem(name, JSON.stringify(v))
    } catch {
      /* private window: for this visit only */
    }
    subs.forEach((f) => f())
  }
  const use = () => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), read)
  return { read, write, use }
}
const hiddenPref = pref<string[]>('hidden', [])
const readPref = pref<Record<string, number>>('read', {})

export function useHidden(): ReadonlySet<string> {
  const list = hiddenPref.use()
  return useMemo(() => new Set(Array.isArray(list) ? list : []), [list])
}
export const hidePerson = (by: string) => hiddenPref.write([...new Set([...hiddenPref.read(), by])].slice(-500))
export const unhideAll = () => hiddenPref.write([])
export const useRead = () => readPref.use()
export const lastRead = (site: string) => Number(readPref.read()[site]) || 0
export function markRead(site: string, at: number) {
  if (at > lastRead(site)) readPref.write({ ...readPref.read(), [site]: at })
}

/** Everything the cards need: rooms, people and reactions. */
export function useTalk(store: Store | null | undefined) {
  const posts = useRows(store, 'posts')
  const peopleRows = useRows(store, 'people')
  const reacts = useRows(store, 'reacts')
  const hidden = useHidden()
  return {
    rooms: useMemo(() => roomsFrom(posts as Row[]), [posts]),
    people: useMemo(() => peopleFrom(peopleRows as Row[]), [peopleRows]),
    reactions: useMemo(() => reactionsFrom(reacts as Row[], hidden), [reacts, hidden]),
    reacts: reacts as Row[],
    hidden,
  }
}

/** Says this page is open on a site, and notices who else is. */
export function useHere(store: Store | null | undefined, site: string, named: boolean) {
  const rows = useRows(store, 'here')
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 2500)
    return () => clearInterval(t)
  }, [])
  useEffect(() => {
    if (!store || !named) return
    const beat = () => {
      if (!document.hidden) void store.put('here', 'now', { s: site }).catch(() => {})
    }
    beat()
    const t = setInterval(beat, BEAT_MS)
    document.addEventListener('visibilitychange', beat)
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', beat)
      void store.put('here', 'now', { s: '' }).catch(() => {})
    }
  }, [store, site, named])
  const [typedAt, setTypedAt] = useState(0)
  const onTyping = useCallback(() => {
    if (!store || !named || Date.now() - typedAt < 5000) return
    setTypedAt(Date.now())
    void store.put('here', 'now', { s: site, y: 1 }).catch(() => {})
  }, [store, site, named, typedAt])
  const stopped = useCallback(() => {
    if (!store || !typedAt) return
    setTypedAt(0)
    void store.put('here', 'now', { s: site }).catch(() => {})
  }, [store, site, typedAt])
  return { ...useMemo(() => hereFrom(rows as Row[], site, now), [rows, site, now]), onTyping, onStopped: stopped }
}

// ── writing ──────────────────────────────────────────────────────────────────

export const send = (store: Store, site: string, text: string, reply: string | null) =>
  store.put('posts', `${site}:${newId()}`, { x: tidy(text), ...(reply && { r: reply }) })
export const edit = (store: Store, m: Message, text: string) => store.put('posts', m.key, { x: tidy(text), ...(m.reply && { r: m.reply }), e: 1 })
export const react = (store: Store, rows: Row[], target: string, emoji: string) => {
  const next = toggled(rows, target, emoji)
  return next ? store.put('reacts', target, next) : store.remove('reacts', target)
}
export async function saveProfile(store: Store, name: string, avatar: string) {
  const w = await store.put('people', 'me', { n: name.normalize('NFKC').trim(), a: avatar })
  // Asks the browser not to clear this site's data when it runs low on space.
  void navigator.storage?.persist?.().catch(() => {})
  return w
}
