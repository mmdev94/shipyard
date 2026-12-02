import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { Store } from '../../lib/deploys.ts'
import { AVATARS, idOfPerson, nameProblem, nameTaken, type Person } from '../../lib/talk.ts'
import { saveProfile } from '../../lib/useTalk.ts'
import { Avatar } from './bits'

/**
 * Asked once, the first time someone opens a site's page: the name others see.
 * The same dialog edits it later, and moves the ID to another device.
 */
export function IdentityDialog({ store, people, first, onClose }: { store: Store; people: Map<string, Person>; first: boolean; onClose: () => void }) {
  const mine = people.get(store.me)
  const box = useRef<HTMLDialogElement>(null)
  const [name, setName] = useState(mine?.name ?? '')
  const [avatar, setAvatar] = useState(() => mine?.avatar ?? AVATARS[crypto.getRandomValues(new Uint8Array(1))[0] % AVATARS.length])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [part, setPart] = useState<'name' | 'move' | 'have'>('name')
  const [code, setCode] = useState('')
  const [shown, setShown] = useState('')
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    const d = box.current
    d?.showModal()
    return () => d?.close()
  }, [])

  const problem = name ? (nameProblem(name) ?? (nameTaken(people, name, store.me) ? 'Someone already goes by that name. Pick another, so nobody mixes you up.' : null)) : null
  const save = async (e: FormEvent) => {
    e.preventDefault()
    if (!name.trim() || problem) return
    setBusy(true)
    setError('')
    try {
      await saveProfile(store, name, avatar)
      onClose()
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }
  const become = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await store.importKey(code)
      location.reload()
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }
  const reveal = async () => {
    setError('')
    try {
      setShown(await store.exportKey())
    } catch (err) {
      setError(`${(err as Error).message}.`)
    }
  }
  const tab = 'text-[14px] font-semibold text-accent underline decoration-accent/40 underline-offset-4 hover:decoration-accent'

  return (
    <dialog
      ref={box}
      aria-labelledby="id-title"
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      data-lenis-prevent
      className="rounded-lg m-auto max-h-[92vh] w-[min(480px,calc(100vw-32px))] overflow-auto border border-line bg-surface p-6 text-ink backdrop:bg-[#14121f]/55 sm:p-7"
    >
      <h2 id="id-title" className="font-display text-[1.5rem] font-semibold tracking-[-0.025em]">
        {part === 'move' ? 'Your ID code' : part === 'have' ? 'Use an ID you already have' : first ? 'What should people call you?' : 'Your name and picture'}
      </h2>
      {part === 'name' && (
        <form onSubmit={save} className="mt-1.5">
          <p className="text-[15px] leading-relaxed text-muted">
            {first ? 'One name for every site’s chat. No account, no email, no password. It never expires, and you can change it whenever you like.' : 'A new name shows on everything you’ve written.'}
          </p>
          <label htmlFor="id-name" className="mt-5 block text-[14px] font-semibold">Name</label>
          <div className="mt-1.5 flex items-center gap-3">
            <Avatar p={{ by: store.me, id: idOfPerson(store.me), name, avatar, mine: true }} size={46} />
            <input
              id="id-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={24}
              autoComplete="nickname"
              autoCapitalize="off"
              spellCheck={false}
              autoFocus
              placeholder="anna"
              aria-invalid={Boolean(problem)}
              aria-describedby="id-help"
              className="rounded-lg min-w-0 flex-1 border border-line px-3.5 py-3 text-[16px] outline-none focus:border-accent"
            />
          </div>
          <p id="id-help" className={`mt-2 min-h-[22px] text-[14px] ${problem ? 'text-danger' : 'text-muted'}`} aria-live="polite">
            {problem ?? <>Others see it as <strong className="text-ink">{name.trim() || 'anna'}</strong> <span className="font-mono text-[12.5px]">#{idOfPerson(store.me).slice(0, 5)}</span>. The # part comes from your key.</>}
          </p>
          <fieldset className="mt-3">
            <legend className="text-[14px] font-semibold">Picture</legend>
            <div className="mt-1.5 grid grid-cols-8 gap-1">
              {AVATARS.map((a) => (
                <button key={a} type="button" aria-label={`Picture ${a}`} aria-pressed={a === avatar} onClick={() => setAvatar(a)} className={`rounded-lg grid h-10 place-items-center border text-[21px] leading-none ${a === avatar ? 'border-accent bg-accentSoft' : 'border-transparent hover:bg-bg2'}`}>
                  {a}
                </button>
              ))}
            </div>
          </fieldset>
          {error && <p className="mt-3 text-[14px] text-danger">{error}</p>}
          <div className="mt-5 flex flex-wrap items-center gap-2">
            <button type="submit" disabled={busy || !name.trim() || Boolean(problem)} className="rounded-lg min-h-[44px] border border-accent bg-accent px-5 font-semibold text-white hover:bg-accentHover disabled:opacity-45">
              {busy ? 'Saving…' : first ? 'Start chatting' : 'Save'}
            </button>
            <button type="button" onClick={onClose} className="rounded-lg min-h-[44px] border border-line px-4 font-semibold text-ink2 hover:border-ink/30">
              {first ? 'Just look around' : 'Cancel'}
            </button>
          </div>
          <div className="mt-5 flex flex-wrap gap-x-5 gap-y-2 border-t border-line pt-4">
            {!first && <button type="button" onClick={() => setPart('move')} className={tab}>Use this ID on another device, or back it up</button>}
            <button type="button" onClick={() => setPart('have')} className={tab}>I already have an ID</button>
          </div>
        </form>
      )}
      {part === 'move' && (
        <div className="mt-1.5 text-[15px] leading-relaxed text-muted">
          <p>Your ID is a private key in this browser. This code is that key: paste it on your other device, or keep it somewhere safe in case this browser’s data is cleared.</p>
          <p className="mt-2 font-semibold text-warnText">Whoever has the code can write as you, and it can’t be changed. Don’t share it.</p>
          {shown ? (
            <>
              <code className="rounded-lg font-mono mt-4 block max-h-[120px] overflow-auto break-all border border-line bg-bg2 p-3 text-[12.5px] text-ink" data-lenis-prevent>{shown}</code>
              <button
                type="button"
                onClick={() => navigator.clipboard.writeText(shown).then(() => setCopied(true), () => setError('Couldn’t copy. Select the code and copy it.'))}
                className="rounded-lg mt-3 min-h-[44px] border border-accent bg-accent px-5 font-semibold text-white hover:bg-accentHover"
              >
                {copied ? 'Copied' : 'Copy the code'}
              </button>
            </>
          ) : (
            <button type="button" onClick={() => void reveal()} className="rounded-lg mt-4 min-h-[44px] border border-line px-5 font-semibold text-ink hover:border-ink/30">Show my ID code</button>
          )}
          {error && <p className="mt-3 text-[14px] text-danger">{error}</p>}
          <p className="mt-5"><button type="button" onClick={() => setPart('name')} className={tab}>Back</button></p>
        </div>
      )}
      {part === 'have' && (
        <form onSubmit={become} className="mt-1.5 text-[15px] leading-relaxed text-muted">
          <p>Paste the code from your other device. This browser then becomes the same person, with the same name and messages.{mine?.name ? ' The ID this browser has now is replaced; copy its code first if you want to keep it.' : ''}</p>
          <label htmlFor="id-code" className="mt-4 block text-[14px] font-semibold text-ink">ID code</label>
          <input id="id-code" type="text" autoComplete="off" autoCapitalize="off" spellCheck={false} value={code} onChange={(e) => setCode(e.target.value)} placeholder="id1_…" className="rounded-lg font-mono mt-1.5 w-full border border-line px-3.5 py-3 text-[15px] outline-none focus:border-accent" />
          {error && <p className="mt-3 text-[14px] text-danger">{error[0].toUpperCase() + error.slice(1)}.</p>}
          <div className="mt-4 flex flex-wrap items-center gap-4">
            <button type="submit" disabled={busy || !code.trim()} className="rounded-lg min-h-[44px] border border-accent bg-accent px-5 font-semibold text-white hover:bg-accentHover disabled:opacity-45">Use this ID</button>
            <button type="button" onClick={() => setPart('name')} className={tab}>Back</button>
          </div>
        </form>
      )}
    </dialog>
  )
}
