// The proof on the Storage page: reads everything each replica holds, straight
// from this site, and checks it in the browser — every signature, whether the
// replicas agree, and which entries are older than the version that's running
// (only a redeploy that carried them over, or a visitor, can have put them there).
// @ts-expect-error plain JavaScript
import { badShape, clean, verify } from '../../shipyard-store/core.mjs'

/** The name in Shipyard's own store.config.json. */
export const STORE_APP = 'shipyard'

/** Who is on a page right now: rewritten every few seconds, so it isn't counted as data. */
const PASSING = 'here'
export const heldKey = (c: string, by: string, k: string) => `${c} ${by}/${k}`

export interface StoreCheck {
  replicas: { id: string; upMs: number; entries: number; fromSnapshot: number }[]
  /** distinct entries across the replicas (deleted ones included) */
  entries: number
  signed: number
  bad: number
  /** every replica holds exactly the same entries */
  agree: boolean
  /** written before any replica running now had started */
  older: number
  oldest: number | null
  /** when the replica that has run longest started */
  started: number
  /** collection, author and key → the replicas that hold it (what was deleted is left out) */
  heldBy: Map<string, string[]>
  ms: number
}

type Entry = { c: string; k: string; v: unknown; t: number; by: string; sig: string }
interface Info { id: string; app: string; upMs: number; fromSnapshot: number }

export async function checkStore(app: string, opts: { base?: string; replicas?: number; fetchImpl?: typeof fetch; pause?: number } = {}): Promise<StoreCheck> {
  const { base = '/_store', replicas = 3, fetchImpl = fetch, pause = 150 } = opts
  const get = async <T,>(path: string): Promise<T> => {
    const r = await fetchImpl(`${base}/${path}`, { cache: 'no-store' })
    if (!r.ok) throw new Error(`the store answered ${r.status}`)
    return (await r.json()) as T
  }
  const t0 = Date.now()
  const infos = new Map<string, Info>()
  const held = new Map<string, Entry[]>()
  // Requests land on a random replica: ask until each has answered both questions.
  // A few at a time, so it takes a second or two rather than ten.
  let failed: unknown = null
  // Four rounds are 16 answers of each kind: a running replica is missed one time in 600.
  for (let i = 0; i < 4 && (infos.size < replicas || held.size < replicas); i++) {
    const asks = [
      ...(infos.size < replicas ? Array.from({ length: 4 }, () => get<Info>('info').then((x) => void infos.set(x.id, x))) : []),
      ...(held.size < replicas ? Array.from({ length: 4 }, () => get<{ id: string; entries: Entry[] }>('export').then((x) => void held.set(x.id, Array.isArray(x.entries) ? x.entries.filter((e) => e?.c !== PASSING) : []))) : []),
    ]
    for (const r of await Promise.allSettled(asks)) if (r.status === 'rejected') failed = r.reason
    if (i > 1) await new Promise((r) => setTimeout(r, pause))
  }
  if (!infos.size || !held.size) throw failed ?? new Error('no answer')
  if ([...infos.values()].some((x) => x.app !== app)) throw new Error('another app answered')
  const bySig = new Map<string, Entry>()
  for (const list of held.values()) for (const e of list) bySig.set(JSON.stringify(e), e)
  let signed = 0
  let bad = 0
  const good: Entry[] = []
  for (const e of bySig.values()) {
    if (!badShape(e, Date.now() + 60_000) && (await verify(app, clean(e)))) {
      signed++
      good.push(e)
    } else bad++
  }
  const sets = [...held.values()].map((list) => list.map((e) => JSON.stringify(e)).sort().join())
  const longest = Math.max(0, ...[...infos.values()].map((x) => x.upMs))
  const started = Date.now() - longest
  const live = good.filter((e) => e.v !== null)
  const sound = new Set(good.map((e) => e.sig))
  const heldBy = new Map<string, string[]>()
  for (const [id, list] of held)
    for (const e of list) if (sound.has(e.sig) && e.v !== null) heldBy.set(heldKey(e.c, e.by, e.k), [...(heldBy.get(heldKey(e.c, e.by, e.k)) ?? []), id])
  return {
    replicas: [...infos.values()].map((x) => ({ id: x.id, upMs: x.upMs, entries: held.get(x.id)?.length ?? 0, fromSnapshot: x.fromSnapshot })).sort((a, b) => (a.id < b.id ? -1 : 1)),
    entries: bySig.size,
    signed,
    bad,
    agree: held.size > 1 && sets.every((s) => s === sets[0]),
    older: live.filter((e) => e.t < started).length,
    oldest: live.length ? Math.min(...live.map((e) => e.t)) : null,
    started,
    heldBy,
    ms: Date.now() - t0,
  }
}
