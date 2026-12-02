import { useMemo, useState } from 'react'
import { anonymousGet, checkDeploy, keyOf, listed, remember, useListed, useStore } from '../lib/deploys.ts'
import { href } from '../lib/route'

/** In the tracker: lists this deploy publicly, if the visitor chooses to. */
export function AddDeploy({ owner, repo, id }: { owner: string; repo: string; id: number }) {
  const store = useStore()
  const items = useListed(store)
  const there = useMemo(() => listed(items).find((l) => l.id === id && `${l.owner}/${l.repo}`.toLowerCase() === `${owner}/${repo}`.toLowerCase()), [items, id, owner, repo])
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null)
  if (!store) return null
  const add = async () => {
    setBusy(true)
    setNote(null)
    try {
      const l = { owner, repo, id }
      // asked without the token, so it's only what everyone can see
      const v = await checkDeploy(l, anonymousGet)
      if (!v.ok) throw new Error(`${v.why} Only deploys of public repos can be listed.`)
      remember(l, v)
      const r = await (await store.put('deploys', keyOf(id), { r: `${owner}/${repo}` })).saved
      setNote({ text: r.queued ? 'Kept in this browser; it goes out when the site answers.' : `Saved on ${r.replicas} of 3 replicas.` })
    } catch (e) {
      setNote({ text: (e as Error).message, bad: true })
    }
    setBusy(false)
  }
  const remove = async () => {
    setBusy(true)
    try {
      await (await store.remove('deploys', keyOf(id))).saved
      setNote({ text: 'Taken off the list.' })
    } catch (e) {
      setNote({ text: (e as Error).message, bad: true })
    }
    setBusy(false)
  }
  return (
    <div className="rounded-lg mt-3 border border-line bg-surface p-4 text-[14px]">
      <p className="font-semibold text-ink">{there ? 'This deploy is on the public list' : 'Add this deploy to the public list'}</p>
      <p className="mt-1 text-muted">
        {there ? (
          <>
            See it with the others in the <a href={href.showcase} className="underline underline-offset-2 hover:text-accent">showcase</a>.
          </>
        ) : (
          'Shows the repo and its ms.computer address in the showcase. Every visitor’s browser checks it on GitHub, so it counts once.'
        )}
      </p>
      {!there && (
        <button type="button" onClick={add} disabled={busy} className="rounded-lg mt-3 border border-accent bg-accent px-4 py-2.5 text-sm font-semibold text-white hover:bg-accentHover disabled:opacity-60">
          {busy ? 'Checking on GitHub…' : 'Add this deploy'}
        </button>
      )}
      {there?.mine && (
        <button type="button" onClick={remove} disabled={busy} className="mt-2 min-h-[32px] text-sm text-muted underline underline-offset-2 hover:text-ink">
          Take it off the list
        </button>
      )}
      <p role="status" className={`mt-2 text-[13px] empty:hidden ${note?.bad ? 'text-danger' : 'text-muted'}`}>
        {note?.text}
      </p>
    </div>
  )
}
