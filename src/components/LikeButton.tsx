import { useState } from 'react'
import type { Store } from '../lib/likes.ts'

/** A like, kept in Shipyard's own storage. Hidden where the site runs without it. */
export function LikeButton({ store, site, name, count, mine, className = '' }: { store: Store | null | undefined; site: string; name: string; count: number; mine: boolean; className?: string }) {
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  if (!store) return null
  const toggle = async () => {
    setBusy(true)
    setNote('')
    try {
      const w = mine ? await store.remove('likes', site) : await store.put('likes', site, 1)
      const r = await w.saved
      setNote(r.queued ? 'Kept in this browser; it goes out when the site answers.' : `Saved on ${r.replicas} of 3 replicas.`)
    } catch (e) {
      setNote((e as Error).message)
    }
    setBusy(false)
  }
  return (
    <>
      <button
        type="button"
        onClick={toggle}
        disabled={busy}
        aria-pressed={mine}
        aria-label={`${mine ? 'Take back your like for' : 'Like'} ${name}, ${count} ${count === 1 ? 'like' : 'likes'}`}
        title={note || 'One like per browser'}
        className={`inline-flex min-h-[32px] items-center gap-1.5 border px-2.5 py-1 text-[13px] font-semibold transition-colors ${mine ? 'border-accent bg-accentSoft text-accent2' : 'border-line bg-white text-ink2 hover:border-accent hover:text-accent'} ${className}`}
      >
        <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" fill={mine ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.6">
          <path d="M8 13.6 2.6 8.3a3.3 3.3 0 0 1 4.7-4.7l.7.7.7-.7a3.3 3.3 0 0 1 4.7 4.7z" />
        </svg>
        {count}
      </button>
      <span role="status" className="sr-only">
        {note}
      </span>
    </>
  )
}
