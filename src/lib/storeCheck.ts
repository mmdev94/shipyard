// The proof on the Storage page: reads everything each replica holds, straight
// from this site, and checks it in the browser — every signature, whether the
// replicas agree, and which entries are older than the version that's running
// (only a redeploy that carried them over, or a visitor, can have put them there).
// @ts-expect-error plain JavaScript
import { badShape, clean, verify } from '../../shipyard-store/core.mjs'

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
  for (let i = 0; i < 40 && (infos.size < replicas || held.size < replicas); i++) {
    if (infos.size < replicas) {
      const x = await get<Info>('info')
      if (x.app !== app) throw new Error('another app answered')
      infos.set(x.id, x)
    }
    if (held.size < replicas) {
      const x = await get<{ id: string; entries: Entry[] }>('export')
      if (!held.has(x.id)) held.set(x.id, Array.isArray(x.entries) ? x.entries : [])
    }
    if (i > 3) await new Promise((r) => setTimeout(r, pause))
  }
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
  return {
    replicas: [...infos.values()].map((x) => ({ id: x.id, upMs: x.upMs, entries: held.get(x.id)?.length ?? 0, fromSnapshot: x.fromSnapshot })).sort((a, b) => (a.id < b.id ? -1 : 1)),
    entries: bySig.size,
    signed,
    bad,
    agree: held.size > 1 && sets.every((s) => s === sets[0]),
    older: live.filter((e) => e.t < started).length,
    oldest: live.length ? Math.min(...live.map((e) => e.t)) : null,
    ms: Date.now() - t0,
  }
}
