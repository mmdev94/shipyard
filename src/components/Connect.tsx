import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type FormEvent, type FocusEvent as RFocusEvent } from 'react'
import { canKeepHere, endedOnItsOwn, signIn, signOut, useNotice, useRestoring, useSession, type Notice, type Session } from '../lib/github/client.ts'
import { isWrite, setActivityOpen, useActivity } from '../lib/github/activity.ts'
import { DAY, keepPrefOr, MAX_DAYS, parseDays, setKeepPref, untilText } from '../lib/github/keep.ts'
import { CONNECT_PERMISSIONS, connectTokenUrl, tokenDays } from '../lib/setup'
import { gsap, reduced } from '../lib/motion'
import { useRoute } from '../lib/route'
import { ActivityButton } from './Activity'

// ── words ───────────────────────────────────────────────────────────────────

/** The date and time as one piece that never breaks across lines (no "03:10" with "AM." alone below it). */
const when = (ms: number) => untilText(ms).replace(/ /g, ' ')

/** Where the token is kept and until when, in one line (the connected card and both menus). */
export function keptLine(s: Session): string {
  if (s.until != null) return `Kept in this browser until ${when(s.until)}.`
  if (s.fellBack) return 'This browser couldn’t keep it safely, so it’s in this tab only — refresh to forget it.'
  return 'Kept in this tab only — refresh to forget it.'
}

export function noticeText(n: Notice): string {
  switch (n.why) {
    case 'expired':
      return 'GitHub stopped accepting your token (it expired or was revoked), so Shipyard forgot it.'
    case 'ended':
      if (!n.days) return 'The time you chose is up, so Shipyard forgot your GitHub token.'
      return `The ${n.days === 1 ? 'one day' : `${n.days} days`} you chose ${n.days === 1 ? 'is' : 'are'} up, so Shipyard forgot your GitHub token.`
    case 'unreadable':
      return 'Shipyard couldn’t read the GitHub token kept in this browser, so it deleted it.'
    case 'noAnswer':
      return 'This browser’s storage didn’t answer in time, so Shipyard couldn’t use the GitHub token kept here. It’s still kept — reload to try again.'
    case 'signedOut':
      return 'Disconnected — Shipyard forgot your GitHub token.'
  }
}

const btnLine = 't-button rounded-lg border border-line bg-surface px-3 py-1.5 text-ink2 hover:border-ink/30'
const menuButton = () => document.querySelector<HTMLElement>('[aria-controls="mobile-menu"]')

// ── how long to stay connected ──────────────────────────────────────────────

type Choice = 'tab' | '1' | '15' | 'custom'
const CHOICES: { id: Choice; label: string }[] = [
  { id: 'tab', label: 'This tab' },
  { id: '1', label: '1 day' },
  { id: '15', label: '15 days' },
  { id: 'custom', label: 'Custom' },
]
const CUSTOM_DEFAULT = '30'

function choiceFor(days: number | null): { choice: Choice; custom: string } {
  if (!days) return { choice: 'tab', custom: CUSTOM_DEFAULT }
  if (days === 1 || days === 15) return { choice: String(days) as Choice, custom: CUSTOM_DEFAULT }
  return { choice: 'custom', custom: String(days) }
}

/** null while the browser is asked (a few milliseconds), then whether it can keep a token. */
function useCanKeep(): boolean | null {
  const [can, setCan] = useState<boolean | null>(null)
  useEffect(() => {
    let alive = true
    canKeepHere().then(
      (v) => alive && setCan(v),
      () => alive && setCan(false),
    )
    return () => {
      alive = false
    }
  }, [])
  return can
}

/** A browser that has never chosen starts from this many days. */
const FIRST_DAYS = 15

/**
 * The three steps: make a token on GitHub, paste it, and say how long Shipyard
 * keeps it, right by the button that connects, which names that choice
 * ("Connect for 15 days"). The token's expiry on GitHub follows the choice too.
 * Replacing a token is the same form: the current token stays in use until
 * GitHub accepts the new one.
 */
function TokenForm({
  owner,
  mode = 'connect',
  initialDays,
  onDone,
  onCancel,
  focusFirst = false,
}: {
  owner?: string
  mode?: 'connect' | 'replace'
  /** the duration to start from: the session's when replacing, else the last choice in this browser */
  initialDays?: number | null
  onDone?: () => void
  onCancel?: () => void
  focusFirst?: boolean
}) {
  const id = useId()
  const [{ choice, custom }, setPick] = useState(() => choiceFor(initialDays === undefined ? keepPrefOr(FIRST_DAYS) : initialDays))
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const canKeep = useCanKeep()
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (focusFirst) field.current?.focus()
  }, [focusFirst])
  // A form that can be cancelled takes the check under way with it, however it
  // goes (Cancel, the dialog's Close or Escape, Disconnect meanwhile), at once:
  // the new token must not take over a moment later. A plain connect carries on
  // if the visitor moves to another page while GitHub answers.
  const pending = useRef<AbortController | null>(null)
  const cancellable = Boolean(onCancel)
  useLayoutEffect(() => {
    if (cancellable) return () => pending.current?.abort()
  }, [cancellable])

  // a browser that can't keep it safely: this tab only, whatever was chosen before
  const locked = canKeep === false
  const picked: Choice = locked ? 'tab' : choice
  const customDays = parseDays(custom)
  const invalid = picked === 'custom' && customDays === null
  const days = picked === 'tab' ? null : picked === 'custom' ? customDays : Number(picked)
  const lives = tokenDays(days)
  // the days the token was made for, when its link was opened from here: a longer
  // choice afterwards still ends when GitHub expires the token, so the form says so
  const [madeFor, setMadeFor] = useState<number | null>(null)
  const outlived = days != null && madeFor != null && days > madeFor
  const forDays = days ? (days === 1 ? '1 day' : `${days} days`) : null
  const action = mode === 'replace' ? (forDays ? `Use it for ${forDays}` : 'Use it in this tab only') : forDays ? `Connect for ${forDays}` : 'Connect for this tab only'

  const pick = (c: Choice, text = custom) => {
    setPick({ choice: c, custom: text })
    const d = c === 'tab' ? null : c === 'custom' ? parseDays(text) : Number(c)
    // remembered for the next connect in this browser (a plain preference, not a secret)
    if (c !== 'custom' || d !== null) setKeepPref(d)
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy || invalid || !value.trim()) return
    const ctl = (pending.current = new AbortController())
    setBusy(true)
    setError('')
    try {
      await signIn(value, { keepDays: days, signal: ctl.signal })
      setValue('')
      onDone?.()
    } catch (err) {
      // called off: the form is going, with nothing to say
      if (!ctl.signal.aborted) setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const cancel = () => {
    pending.current?.abort()
    onCancel?.()
  }

  return (
    <form onSubmit={submit} noValidate>
      <ol className="t-small space-y-4 text-ink2">
        <li>
          <span aria-hidden className="font-mono mr-2 text-accent">1</span>
          <a href={connectTokenUrl(owner, days)} target="_blank" rel="noopener" onClick={() => setMadeFor(lives)} onAuxClick={() => setMadeFor(lives)} className="text-accent underline underline-offset-4">
            Create a token on GitHub ↗
          </a>{' '}
          — it’s prefilled and expires in {lives} days. Under <em>Repository access</em> choose the repos to deploy, then <em>Generate token</em>.
          <details className="t-small mt-1.5 text-muted">
            <summary className="cursor-pointer">What it can do</summary>
            <ul className="mt-2 space-y-1">
              {CONNECT_PERMISSIONS.map(([p, lvl, why]) => (
                <li key={p}>
                  <code className="t-code text-ink2">{p}: {lvl}</code> — {why}
                </li>
              ))}
              <li>
                No account settings and no Administration, so it can’t delete or rename repos. It expires in {lives} days
                {(days ?? 0) < 7 ? ' — never sooner, as a first deploy’s run uses it too' : ''}.
              </li>
            </ul>
          </details>
        </li>
        <li>
          <span aria-hidden className="font-mono mr-2 text-accent">2</span>Paste it here:
          <input
            ref={field}
            type="password"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="github_pat_…"
            autoComplete="off"
            spellCheck={false}
            className="rounded-lg font-mono t-small mt-2 block w-full min-w-0 border border-line bg-surface px-3 py-2.5 outline-none focus:border-accent"
            aria-label="GitHub token"
          />
        </li>
        <li>
          <fieldset aria-describedby={invalid ? `${id}-days-error` : `${id}-hint`}>
            <legend className="t-small text-ink2">
              <span aria-hidden className="font-mono mr-2 text-accent">3</span>How long should Shipyard keep you connected?
            </legend>
            {/* phones: the four choices in one even row (two on the narrowest), the days field under them */}
            <div className="mt-2 grid grid-cols-2 gap-1.5 min-[360px]:grid-cols-4 sm:flex sm:flex-wrap sm:items-center sm:gap-2">
              {CHOICES.map((c) => (
                <label key={c.id} className="relative flex">
                  <input
                    type="radio"
                    name={`${id}-keep`}
                    value={c.id}
                    checked={picked === c.id}
                    disabled={locked && c.id !== 'tab'}
                    onChange={() => pick(c.id)}
                    className="peer sr-only"
                  />
                  <span className="t-button inline-flex min-h-[40px] w-full cursor-pointer items-center justify-center whitespace-nowrap rounded-lg border border-line bg-surface px-1 text-ink2 sm:w-auto sm:px-3.5 transition-colors hover:border-ink/30 peer-checked:border-accent peer-checked:bg-accentSoft peer-checked:text-accentText peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent peer-disabled:cursor-not-allowed peer-disabled:opacity-45 peer-disabled:hover:border-line">
                    {c.label}
                  </span>
                </label>
              ))}
              {picked === 'custom' && (
                <label className="col-span-full mt-1 inline-flex items-center gap-2 sm:mt-0">
                  <input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={MAX_DAYS}
                    step={1}
                    value={custom}
                    onChange={(e) => pick('custom', e.target.value)}
                    aria-invalid={invalid}
                    aria-describedby={invalid ? `${id}-days-error` : `${id}-hint`}
                    className={`t-small w-[5rem] rounded-lg border bg-surface px-3 py-2 outline-none focus:border-accent ${invalid ? 'border-danger' : 'border-line'}`}
                  />
                  <span className="t-small text-ink2">days</span>
                </label>
              )}
            </div>
            {invalid ? (
              <p id={`${id}-days-error`} role="alert" className="t-fine mt-2 text-danger">
                Enter whole days, from 1 to {MAX_DAYS}.
              </p>
            ) : (
              <p id={`${id}-hint`} aria-live="polite" className="t-fine mt-2 text-pretty">
                {days
                  ? `Kept in this browser, encrypted, until ${when(Date.now() + days * DAY)} — then deleted. Disconnect deletes it at once.`
                  : 'Gone when you refresh or close this tab.'}
                {outlived && ` The token you made expires on GitHub in ${madeFor} days, so it ends then — make a new one from the link above for longer.`}
              </p>
            )}
            {locked && <p className="t-fine mt-1">This browser can’t keep it safely — it stays in this tab.</p>}
          </fieldset>
        </li>
      </ol>
      {/* the button says what it will do: connect, and for how long */}
      <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <button type="submit" disabled={busy || invalid || !value.trim()} className="t-button rounded-lg border border-accent bg-accent px-5 py-2.5 text-white hover:bg-accentHover disabled:opacity-60">
          {busy ? 'Checking…' : action}
        </button>
        {onCancel && (
          <button type="button" onClick={cancel} className="t-button rounded-lg border border-line bg-surface px-4 py-2.5 text-ink2 hover:border-ink/30">
            Cancel
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="t-small mt-2 text-danger">
          {error}
        </p>
      )}
    </form>
  )
}

// ── the card ────────────────────────────────────────────────────────────────

function Connected({ session, owner, onDisconnect }: { session: Session; owner?: string; onDisconnect: () => void }) {
  const [replacing, setReplacing] = useState(false)
  const [replaced, setReplaced] = useState(false)
  const replaceBtn = useRef<HTMLButtonElement>(null)
  const back = useRef(false)
  // closing the form (Cancel or done) puts the focus back on the button that opened it
  useEffect(() => {
    if (!replacing && back.current) {
      back.current = false
      replaceBtn.current?.focus()
    }
  }, [replacing])
  const close = (done: boolean) => {
    back.current = true
    setReplaced(done)
    setReplacing(false)
  }

  return (
    <div className="rounded-lg border border-ok/40 bg-successSoft px-5 py-3.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="flex min-w-0 items-center gap-3">
          <img src={session.viewer.avatar_url} alt="" className="h-8 w-8 shrink-0 rounded-full border border-line" />
          <span className="t-small min-w-0 break-words">
            Connected as <strong>{session.viewer.login}</strong>
            <span className="t-fine block text-muted">
              {keptLine(session)} <ActivityButton className="text-accent underline underline-offset-2" />
            </span>
          </span>
        </span>
        {!replacing && (
          <span className="flex flex-wrap gap-2">
            <button ref={replaceBtn} type="button" onClick={() => (setReplaced(false), setReplacing(true))} className={btnLine}>
              Replace token
            </button>
            <button type="button" onClick={onDisconnect} className={btnLine}>
              Disconnect
            </button>
          </span>
        )}
      </div>
      <p role="status" className={`t-fine text-success ${replaced ? 'mt-2' : ''}`}>
        {replaced ? 'Replaced — Shipyard now uses the new token.' : ''}
      </p>
      {replacing && (
        <div className="mt-4 border-t border-ok/30 pt-4">
          <p className="t-small mb-3 text-ink2">Shipyard keeps using the current token until GitHub accepts the new one.</p>
          <TokenForm owner={owner} mode="replace" initialDays={session.days} onDone={() => close(true)} onCancel={() => close(false)} focusFirst />
        </div>
      )}
    </div>
  )
}

export function ConnectGitHub({ owner, title = 'Connect GitHub to deploy in one click', compact = false }: { owner?: string; title?: string; compact?: boolean }) {
  const session = useSession()
  const restoring = useRestoring()
  const notice = useNotice()
  const heading = useRef<HTMLHeadingElement>(null)
  const refocus = useRef(false)
  // after Disconnect here, the focus goes to the form that takes the card's place
  useEffect(() => {
    if (!session && refocus.current) {
      refocus.current = false
      heading.current?.focus()
    }
  }, [session])

  if (session) return <Connected session={session} owner={owner} onDisconnect={() => ((refocus.current = true), signOut())} />

  if (restoring)
    return (
      <div className="rounded-xl border border-accent/40 bg-surface p-5 md:p-6" aria-busy="true">
        <h2 className="t-title">{title}</h2>
        <p role="status" className="t-small mt-2 text-muted">
          Reconnecting with the token kept in this browser…
        </p>
      </div>
    )

  return (
    <div className="rounded-xl border border-accent/40 bg-surface p-5 md:p-6">
      <h2 ref={heading} tabIndex={-1} className="t-title outline-none">
        {title}
      </h2>
      {endedOnItsOwn(notice) && <p className="t-small rounded-lg mt-3 border border-warn/40 bg-warnSoft px-3.5 py-2.5 text-warnText">{noticeText(notice)}</p>}
      {!compact && (
        <p className="t-small mt-2 max-w-[64ch] text-muted">
          GitHub only lets a server finish a normal sign-in, and Shipyard has no sign-in server — so you paste a short-lived
          token instead. You choose how long Shipyard keeps it: in this tab’s memory only (gone on refresh), or encrypted in
          this browser for the days you pick. Never in cookies or the URL, and it’s sent only to GitHub’s API. This page’s
          security policy blocks every host except GitHub and ms.computer sites.
        </p>
      )}
      <div className="mt-4">
        <TokenForm owner={owner} />
      </div>
    </div>
  )
}

// ── the nav: a menu under the avatar (computers), a row in the phone menu ───

const ITEM = 'block w-full rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-bg2 focus-visible:bg-bg2'

/** Signed-in chip for the nav: opens a small menu, like Docs. */
export function SessionChip() {
  const s = useSession()
  const log = useActivity()
  const { page } = useRoute()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const id = useId()
  useEffect(() => setOpen(false), [page])
  useEffect(() => {
    if (!s) setOpen(false)
  }, [s])
  // drops in, its entries following one after another (as the Docs menu does)
  useLayoutEffect(() => {
    if (!open || !menu.current || reduced()) return
    gsap.fromTo(menu.current, { opacity: 0, y: -8, scale: 0.97 }, { opacity: 1, y: 0, scale: 1, duration: 0.3, ease: 'power3.out', clearProps: 'opacity,transform' })
    gsap.fromTo(menu.current.children, { opacity: 0, y: 6 }, { opacity: 1, y: 0, duration: 0.35, stagger: 0.035, delay: 0.05, ease: 'power3.out', clearProps: 'opacity,transform' })
  }, [open])
  useEffect(() => {
    if (!open) return
    const away = (e: Event) => box.current && !box.current.contains(e.target as Node) && setOpen(false)
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      btn.current?.focus()
    }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', key)
    }
  }, [open])
  if (!s) return null

  // Tab past the last entry closes it (a click on the menu's own text moves the focus nowhere: it stays open)
  const leave = (e: RFocusEvent) => {
    const to = e.relatedTarget as Node | null
    if (open && to && !box.current?.contains(to)) setOpen(false)
  }
  const writes = log.filter((e) => isWrite(e.method)).length
  const pickAnd = (then: () => void) => () => {
    setOpen(false)
    then()
  }

  return (
    <div ref={box} onBlur={leave} className="relative hidden md:block">
      <button
        ref={btn}
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        className={`t-nav inline-flex max-w-[14rem] items-center gap-2 rounded-full border py-1 pl-1 pr-2.5 transition-colors ${open ? 'border-ink/30 bg-bg2 text-ink' : 'border-line text-ink2 hover:border-ink/30 hover:text-ink'}`}
      >
        <img src={s.viewer.avatar_url} alt="" className="h-7 w-7 shrink-0 rounded-full border border-line" />
        <span className="truncate">
          <span className="sr-only">Connected to GitHub as </span>
          {s.viewer.login}
        </span>
        <svg viewBox="0 0 16 16" className={`h-3.5 w-3.5 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden>
          <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <div
        ref={menu}
        id={id}
        hidden={!open}
        className="absolute right-0 top-full z-50 mt-3 w-[320px] origin-top-right whitespace-normal rounded-2xl border border-line bg-surface p-1.5 shadow-pop"
      >
        <div className="px-3 pb-2.5 pt-2">
          {/* a login can be 39 characters with nowhere to break: it wraps inside the menu */}
          <p className="t-small break-words text-ink">
            Connected as <strong>{s.viewer.login}</strong>
          </p>
          <p className="t-fine mt-0.5">{keptLine(s)}</p>
        </div>
        <div className="border-t border-line pt-1.5">
          <a href="/sites" onClick={() => setOpen(false)} className={ITEM}>
            <span className="t-small block font-medium text-ink">My sites</span>
            <span className="t-fine block">What you’ve deployed, with its buttons</span>
          </a>
          {/* the panel doesn't take the focus: it waits on the name button (it was on this item, now hidden), where Escape leaves it */}
          <button
            type="button"
            onClick={pickAnd(() => {
              btn.current?.focus()
              setActivityOpen(true)
            })}
            className={ITEM}
          >
            <span className="t-small block font-medium text-ink">Activity</span>
            <span className="t-fine block">
              What Shipyard did with your token{log.length ? ` · ${log.length} call${log.length === 1 ? '' : 's'}${writes ? `, ${writes} change${writes === 1 ? '' : 's'}` : ''}` : ''}
            </span>
          </button>
          <button type="button" onClick={pickAnd(() => openReplaceDialog(btn.current))} className={ITEM}>
            <span className="t-small block font-medium text-ink">Replace token…</span>
            <span className="t-fine block">Paste a new one — it’s checked first</span>
          </button>
          <button
            type="button"
            onClick={pickAnd(() => {
              signOut()
              // the chip goes with the session: the focus goes back to the start of the header
              document.querySelector<HTMLElement>('header a[aria-label="Shipyard home"]')?.focus()
            })}
            className={ITEM}
          >
            <span className="t-small block font-medium text-danger">Disconnect</span>
            <span className="t-fine block">{s.until != null ? 'Forget it now and delete the kept copy' : 'Forget the token now'}</span>
          </button>
        </div>
      </div>
    </div>
  )
}

/** The phone menu's last row, while connected. */
export function SessionRow({ onClose }: { onClose: () => void }) {
  const s = useSession()
  if (!s) return null
  const then = (go: () => void) => () => {
    onClose()
    go()
  }
  return (
    <div className="mx-auto mt-3 max-w-shell border-t border-line px-3 pt-3 md:hidden">
      <div className="flex items-center gap-3">
        <img src={s.viewer.avatar_url} alt="" className="h-8 w-8 shrink-0 rounded-full border border-line" />
        <p className="min-w-0 flex-1">
          <span className="t-small block truncate text-ink2">
            Connected as <strong className="text-ink">{s.viewer.login}</strong>
          </span>
          <span className="t-fine block">{keptLine(s)}</span>
        </p>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={then(() => {
            // the menu closes under the focus: it waits on the menu button
            menuButton()?.focus()
            setActivityOpen(true)
          })}
          className={`${btnLine} min-h-[40px]`}
        >
          Activity
        </button>
        <button type="button" onClick={then(() => openReplaceDialog(menuButton()))} className={`${btnLine} min-h-[40px]`}>
          Replace token
        </button>
        <button
          type="button"
          onClick={then(() => {
            signOut()
            menuButton()?.focus()
          })}
          className={`${btnLine} min-h-[40px] text-danger`}
        >
          Disconnect
        </button>
      </div>
    </div>
  )
}

// ── mounted once in the frame: the notice, and the Replace token dialog ─────

let replaceOpen = false
// where the focus goes when the dialog closes (the menu item that opened it is gone with its menu)
let replaceFrom: HTMLElement | null = null
const replaceSubs = new Set<() => void>()
const useReplaceOpen = () =>
  useSyncExternalStore(
    (l) => {
      replaceSubs.add(l)
      return () => void replaceSubs.delete(l)
    },
    () => replaceOpen,
  )
function setReplaceOpen(open: boolean) {
  replaceOpen = open
  replaceSubs.forEach((l) => l())
}
export function openReplaceDialog(from: HTMLElement | null) {
  replaceFrom = from
  setReplaceOpen(true)
}

function ReplaceDialog() {
  const open = useReplaceOpen()
  const session = useSession()
  const box = useRef<HTMLDialogElement>(null)
  const done = useRef<HTMLButtonElement>(null)
  const [replaced, setReplaced] = useState(false)
  const id = useId()
  useEffect(() => {
    const d = box.current
    if (!d) return
    if (open && !d.open) {
      d.showModal()
      // into the form: the duration it starts from (the current one)
      d.querySelector<HTMLElement>('fieldset input:checked')?.focus()
    } else if (!open && d.open) d.close()
  }, [open])
  useEffect(() => {
    if (replaced) done.current?.focus()
  }, [replaced])
  // Close, Cancel, Done and Escape all close it through the store too, so the
  // form inside goes at once and takes a check still under way with it (the
  // native close event only comes a moment later)
  const close = () => {
    setReplaceOpen(false)
    box.current?.close()
  }

  return (
    <dialog
      ref={box}
      aria-labelledby={`${id}-title`}
      onCancel={close}
      onClose={() => {
        setReplaceOpen(false)
        setReplaced(false)
        // the browser has already tried to give the focus back (to the menu item, now gone): the menu's button gets it
        const el = replaceFrom
        replaceFrom = null
        if (el?.isConnected && el.getClientRects().length > 0) el.focus()
      }}
      data-lenis-prevent
      className="rounded-xl m-auto max-h-[92vh] w-[min(600px,calc(100vw-32px))] overflow-auto border border-line bg-surface p-6 text-ink backdrop:bg-[#14121f]/55 sm:p-7"
    >
      {open &&
        (replaced && session ? (
          <div>
            <h2 id={`${id}-title`} className="t-title">
              Token replaced
            </h2>
            <p id={`${id}-done`} role="status" className="t-small mt-1.5 text-muted">
              Shipyard now uses the new token. Connected as <strong className="text-ink">{session.viewer.login}</strong> — {keptLine(session)}
            </p>
            {/* the focus lands here as the result appears: described by it, so it's read out */}
            <button ref={done} type="button" onClick={close} aria-describedby={`${id}-done`} className="t-button rounded-lg mt-5 min-h-[44px] border border-accent bg-accent px-5 text-white hover:bg-accentHover">
              Done
            </button>
          </div>
        ) : (
          <>
            <div className="flex items-start justify-between gap-4">
              <h2 id={`${id}-title`} className="t-title">
                Replace your GitHub token
              </h2>
              <button type="button" onClick={close} className="t-button rounded-lg border border-line px-3 py-1.5 hover:border-ink/30">
                Close
              </button>
            </div>
            <p className="t-small mb-4 mt-1.5 text-muted">
              {session ? 'Shipyard keeps using the current token until GitHub accepts the new one. Then the new one replaces it — its copy in this browser too.' : 'You’re not connected right now: this connects you.'}
            </p>
            <TokenForm mode="replace" initialDays={session?.days ?? null} onDone={() => replaceOpen && setReplaced(true)} onCancel={close} />
          </>
        ))}
    </dialog>
  )
}

const AUTO_HIDE = 10_000

/** A small notice when the session ends (on its own, or by Disconnect). Hides after 10 s; hovering or focusing it holds it. */
function SessionNotice() {
  const notice = useNotice()
  const [shown, setShown] = useState<Notice | null>(null)
  const [held, setHeld] = useState(false)
  useEffect(() => {
    setShown(notice)
    setHeld(false)
  }, [notice])
  useEffect(() => {
    if (!shown || held) return
    const t = setTimeout(() => setShown(null), AUTO_HIDE)
    return () => clearTimeout(t)
  }, [shown, held])
  // just under the header, wherever it is: on the preview site a banner sits
  // above it until the page scrolls past, and it must not cover the menu button
  const layer = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!shown) return
    const place = () => {
      const bottom = document.querySelector('header')?.getBoundingClientRect().bottom ?? 64
      if (layer.current) layer.current.style.top = `${Math.max(0, bottom) + 12}px`
    }
    place()
    addEventListener('scroll', place, { passive: true })
    addEventListener('resize', place)
    return () => {
      removeEventListener('scroll', place)
      removeEventListener('resize', place)
    }
  }, [shown])

  return (
    <div ref={layer} aria-live="polite" className="pointer-events-none fixed inset-x-0 top-[76px] z-50 flex justify-center px-4 md:justify-end md:px-6">
      {shown && (
        <div
          onPointerEnter={() => setHeld(true)}
          onPointerLeave={() => setHeld(false)}
          onFocus={() => setHeld(true)}
          onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setHeld(false)}
          className="pointer-events-auto flex w-full max-w-[26rem] animate-[pop-in_0.3s_cubic-bezier(0.16,1,0.3,1)_both] items-start gap-3 rounded-xl border border-line bg-surface py-3 pl-4 pr-2 shadow-pop"
        >
          <span aria-hidden className={`mt-[7px] h-2 w-2 shrink-0 rounded-full ${shown.why === 'signedOut' ? 'bg-muted' : 'bg-warn'}`} />
          <p className="t-small min-w-0 flex-1 text-ink2">
            {noticeText(shown)}
            {endedOnItsOwn(shown) && (
              <>
                {' '}
                <a href="/sites" onClick={() => setShown(null)} className="whitespace-nowrap text-accent underline underline-offset-2">
                  Connect again
                </a>
              </>
            )}
          </p>
          <button type="button" aria-label="Dismiss" onClick={() => setShown(null)} className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-muted hover:bg-bg2 hover:text-ink">
            <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" aria-hidden>
              <path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </button>
        </div>
      )}
    </div>
  )
}

/** Mounted once in the frame (App's Shell). */
export function SessionLayer() {
  return (
    <>
      <SessionNotice />
      <ReplaceDialog />
    </>
  )
}
