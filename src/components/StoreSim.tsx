import { useEffect, useRef, useState } from 'react'

// A small model of the store's own rules: three replicas that share nothing,
// two visitors who do the carrying. Every tick a visitor reaches one random
// replica, exactly like a real request does, and the two compare notes.

type Note = { id: number; hue: number }
interface State {
  replicas: { id: number; up: boolean; notes: Note[] }[]
  visitors: { name: string; here: boolean; notes: Note[]; at: number | null }[]
  next: number
  said: string
}
const HUES = [262, 200, 150, 40, 12, 330, 95, 220]
const note = (n: number): Note => ({ id: n, hue: HUES[n % HUES.length] })
const union = (a: Note[], b: Note[]) => [...new Map([...a, ...b].map((n) => [n.id, n])).values()].sort((x, y) => x.id - y.id)
const same = (a: Note[], b: Note[]) => a.length === b.length && a.every((n, i) => n.id === b[i].id)
const start = (): State => {
  const notes = [0, 1, 2, 3].map(note)
  return {
    replicas: [1, 2, 3].map((id) => ({ id, up: true, notes })),
    visitors: [
      { name: 'You', here: true, notes, at: null },
      { name: 'Another visitor', here: true, notes, at: null },
    ],
    next: 4,
    said: 'Four notes, on three replicas and in two browsers.',
  }
}

function Squares({ notes }: { notes: Note[] }) {
  return (
    <span className="mt-3 flex min-h-[44px] flex-wrap content-start gap-1.5">
      {notes.length === 0 && <span className="text-[13px] text-muted">empty</span>}
      {notes.map((n) => (
        <span key={n.id} className="grid h-5 w-5 place-items-center rounded-[3px] font-mono text-[10px] text-white" style={{ background: `hsl(${n.hue} 52% 45%)` }}>
          {n.id + 1}
        </span>
      ))}
    </span>
  )
}

export function StoreSim() {
  const [s, setS] = useState(start)
  const turn = useRef(0)
  useEffect(() => {
    const t = setInterval(() => {
      if (document.hidden) return
      setS((s) => {
        const i = turn.current++ % s.visitors.length
        const v = s.visitors[i]
        const r = s.replicas[Math.floor(Math.random() * 3)]
        const clear = s.visitors.map((x, n) => ({ ...x, at: n === i ? (v.here && r.up ? r.id : null) : x.at }))
        if (!v.here || !r.up) return { ...s, visitors: clear }
        const all = union(v.notes, r.notes)
        const filled = !same(all, r.notes)
        if (!filled && same(all, v.notes)) return { ...s, visitors: clear }
        return {
          ...s,
          replicas: s.replicas.map((x) => (x.id === r.id ? { ...x, notes: all } : x)),
          visitors: clear.map((x, n) => (n === i ? { ...x, notes: all } : x)),
          said: filled ? `${v.name} reached replica ${r.id} and put back what it was missing.` : `${v.name} read something new from replica ${r.id}.`,
        }
      })
    }, 900)
    return () => clearInterval(t)
  }, [])

  // A lost replica is replaced by an empty one a moment later, as ms.computer does.
  const lose = (which: (id: number) => boolean, said: string) => {
    setS((s) => ({ ...s, said, replicas: s.replicas.map((r) => (which(r.id) ? { ...r, up: false, notes: [] } : r)) }))
    setTimeout(() => setS((s) => ({ ...s, replicas: s.replicas.map((r) => (r.up ? r : { ...r, up: true })) })), 1600)
  }
  const write = () =>
    setS((s) => {
      const n = note(s.next)
      const up = s.replicas.filter((r) => r.up)
      return {
        ...s,
        next: s.next + 1,
        said: up.length === 3 ? `Note ${n.id + 1} went to all three replicas.` : `Note ${n.id + 1} went to ${up.length} of 3; the rest get it when they’re back.`,
        replicas: s.replicas.map((r) => (r.up ? { ...r, notes: union(r.notes, [n]) } : r)),
        visitors: s.visitors.map((v, i) => (i === 0 ? { ...v, notes: union(v.notes, [n]) } : v)),
      }
    })
  const redeploy = () => {
    setS((s) => {
      const snap = s.replicas.reduce<Note[]>((a, r) => union(a, r.notes), [])
      setTimeout(
        () => setS((x) => ({ ...x, said: `The new version started with the ${snap.length} notes the deploy carried over.`, replicas: x.replicas.map((r) => ({ ...r, up: true, notes: union(r.notes, snap) })) })),
        1600,
      )
      return { ...s, said: 'Deploying: the workflow read every replica, and the old version is going down.', replicas: s.replicas.map((r) => ({ ...r, up: false, notes: [] })) }
    })
  }
  const btn = 'border border-line bg-white px-3.5 py-2.5 text-[14px] font-semibold text-ink hover:border-accent hover:text-accent'
  return (
    <div className="border border-line bg-bg2 p-4 sm:p-6">
      <div className="grid gap-3 sm:grid-cols-3">
        {s.replicas.map((r) => {
          const by = s.visitors.filter((v) => v.at === r.id)
          return (
            <div key={r.id} className={`border bg-white p-4 transition-colors ${!r.up ? 'border-dashed border-[#c43d3d] opacity-60' : by.length ? 'border-accent' : 'border-line'}`}>
              <span className="flex items-center justify-between text-[14px] font-semibold text-ink">
                Replica {r.id}
                <span className={`font-mono text-[11px] font-normal ${r.up ? 'text-[#13804a]' : 'text-[#c43d3d]'}`}>{r.up ? 'running' : 'lost'}</span>
              </span>
              <Squares notes={r.notes} />
            </div>
          )
        })}
      </div>
      <p role="status" className="my-4 min-h-[3em] text-[14.5px] text-ink2 sm:min-h-[1.5em]">
        {s.said}
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        {s.visitors.map((v, i) => (
          <div key={v.name} className={`border border-line bg-white p-4 ${v.here ? '' : 'opacity-60'}`}>
            <span className="flex items-center justify-between gap-2 text-[14px] font-semibold text-ink">
              {v.name}
              <button
                type="button"
                className="font-mono text-[11px] font-normal text-accent underline underline-offset-2"
                onClick={() => setS((s) => ({ ...s, said: v.here ? `${v.name} left. Their browser keeps its copy.` : `${v.name} came back.`, visitors: s.visitors.map((x, n) => (n === i ? { ...x, here: !x.here, at: null } : x)) }))}
              >
                {v.here ? 'leave' : 'come back'}
              </button>
            </span>
            <Squares notes={v.notes} />
          </div>
        ))}
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" className={btn} onClick={write}>
          Write a note
        </button>
        <button type="button" className={btn} onClick={() => lose((id) => id === 1 + Math.floor(Date.now() % 3), 'A miner dropped out. Its replica is gone, with everything it held.')}>
          Lose a replica
        </button>
        <button type="button" className={btn} onClick={() => lose(() => true, 'All three replicas are gone at once.')}>
          Lose all three
        </button>
        <button type="button" className={btn} onClick={redeploy}>
          Redeploy
        </button>
        <button type="button" className="px-2 py-2.5 text-[14px] text-muted underline underline-offset-2 hover:text-ink" onClick={() => setS(start())}>
          Start over
        </button>
      </div>
    </div>
  )
}
