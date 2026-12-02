import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import type { Store } from '../../lib/deploys.ts'
import { checkStore, heldKey, STORE_APP, type StoreCheck } from '../../lib/storeCheck.ts'
import { href } from '../../lib/route'
import { label, MAX_TEXT, mentions, MESSAGE_REACTIONS, onlyEmoji, personOf, sameName, tidy, type Message, type Person, type Reaction, type Row } from '../../lib/talk.ts'
import { takeDraft } from '../../lib/draft.ts'
import { edit, hidePerson, lastRead, markRead, react, send } from '../../lib/useTalk.ts'
import { Avatar, EmojiGrid, Name, Popover, ReactionChips, share, Text } from './bits'
import { LinesSkeleton } from '../Skeleton'

const time = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const dayOf = (t: number) => new Date(t).toDateString()
function dayLabel(t: number): string {
  const d = new Date(t)
  const today = new Date()
  const days = Math.round((new Date(today.toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86_400_000)
  return days === 0 ? 'Today' : days === 1 ? 'Yesterday' : d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })
}
const oneLine = (s: string, n = 90) => (s.length > n ? `${s.slice(0, n)}…` : s).replace(/\s+/g, ' ')
const icon = 'grid h-9 min-w-[36px] place-items-center px-2 text-[14px] text-ink2 hover:bg-bg2'
/** Two messages a second apart is talking; faster is a script or a stuck key. */
const PAUSE_MS = 900

export interface ChatProps {
  store: Store
  site: string
  messages: Message[]
  people: Map<string, Person>
  reactions: Map<string, Reaction[]>
  reacts: Row[]
  here: string[]
  typing: string[]
  onTyping: () => void
  onStopped: () => void
  /** asks for a name first; runs `then` right away when there is one */
  withName: (then: () => void) => void
  /** a message linked to */
  target?: string
  /** signed in as a moderator: removals are signed with that key */
  moderator: Store | null
}

function Saved({ m, online }: { m: Message; online: boolean }) {
  if (m.saved === undefined) return null
  const n = Math.min(m.saved, 3)
  return (
    <span className="font-mono inline-flex items-center gap-1 text-[11.5px] text-muted" title={n ? `${n} of the 3 replicas confirmed this message` : 'Waiting for a replica. It’s kept in this browser and sent by itself.'}>
      <span aria-hidden className="inline-flex gap-[2px]">
        {[0, 1, 2].map((i) => (
          <span key={i} className={`h-[7px] w-[7px] rounded-full transition-colors duration-300 ${i < n ? 'bg-success' : 'bg-line'}`} />
        ))}
      </span>
      {n === 0 ? (online ? 'sending' : 'waiting to send') : `${n}/3`}
    </span>
  )
}

/** Where one message is kept, and whether its signature holds: asked of the replicas, checked here. */
function Proof({ m, onClose }: { m: Message; onClose: () => void }) {
  const [check, setCheck] = useState<StoreCheck | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let alive = true
    checkStore(STORE_APP).then(
      (c) => alive && setCheck(c),
      (e) => alive && setError((e as Error).message),
    )
    return () => {
      alive = false
    }
  }, [])
  const holders = check?.heldBy.get(heldKey('posts', m.by, m.key)) ?? []
  return (
    <div className="rounded-lg mt-2 max-w-[460px] border border-accent/40 bg-accentSoft/40 p-3.5 text-[13.5px] leading-relaxed text-ink2">
      <div className="flex items-start justify-between gap-3">
        <strong className="text-ink">How this message is stored</strong>
        <button type="button" onClick={onClose} aria-label="Close" className="-m-2 grid h-9 w-9 place-items-center text-muted hover:text-ink">✕</button>
      </div>
      {error ? (
        <p className="mt-1">Couldn’t ask the replicas: {error}.</p>
      ) : !check ? (
        <LinesSkeleton label="Asking all three replicas" className="mt-2" />
      ) : (
        <ul className="mt-1.5 space-y-1">
          <li>
            {holders.length ? '✓ Signed by its author: your browser just checked it.' : 'None of the replicas that answered has this version yet.'}
          </li>
          <li className="flex flex-wrap items-center gap-1.5">
            Held by {holders.length} of {check.replicas.length} replicas:
            {check.replicas.map((r) => (
              <code key={r.id} className={`font-mono px-1.5 py-0.5 text-[12px] ${holders.includes(r.id) ? 'bg-successSoft text-success' : 'bg-surface text-muted'}`}>{r.id.slice(0, 6)}{holders.includes(r.id) ? ' ✓' : ''}</code>
            ))}
          </li>
          {m.signed < check.started && <li>It’s older than every replica running now, so it outlived a redeploy or a restart.</li>}
          <li>There’s no database. <a href={href.store} className="font-semibold text-accent underline underline-offset-2">How it works</a></li>
        </ul>
      )}
    </div>
  )
}

export function Chat(p: ChatProps) {
  const { store, site, messages, people, reactions, reacts, withName } = p
  const me = people.get(store.me) ?? null
  const names = useCallback((by: string) => label(personOf(people, by)), [people])
  const byRef = useMemo(() => new Map(messages.map((m) => [m.ref, m])), [messages])
  const [status, setStatus] = useState(store.status())
  useEffect(() => store.onStatus(setStatus), [store])

  // ── composing ──
  const [text, setText] = useState(() => takeDraft(site))
  const [reply, setReply] = useState<Message | null>(null)
  const [editing, setEditing] = useState<Message | null>(null)
  const [emoji, setEmoji] = useState(false)
  const [error, setError] = useState('')
  const [pick, setPick] = useState(0)
  const [caret, setCaret] = useState(0)
  const [closedAt, setClosedAt] = useState(-1)
  const box = useRef<HTMLTextAreaElement>(null)
  const sentAt = useRef(0)

  // an idea brought from the showcase is ready to send: the box has the focus (the name dialog gives it back)
  const drafted = useRef(text !== '')
  useEffect(() => {
    if (!drafted.current) return
    const t = box.current
    t?.focus()
    t?.setSelectionRange(t.value.length, t.value.length)
  }, [])

  useLayoutEffect(() => {
    const t = box.current
    if (!t) return
    t.style.height = 'auto'
    t.style.height = `${Math.min(t.scrollHeight, 160)}px`
  }, [text])

  // @name suggestions: people who have written here come first
  const at = /(?:^|\s)@([\p{L}\p{N}_-]{0,20})$/u.exec(text.slice(0, caret))
  const suggestions = useMemo(() => {
    if (!at || closedAt === caret) return []
    const q = sameName(at[1])
    const here = new Set(messages.map((m) => m.by))
    return [...people.values()]
      .filter((x) => x.name && !x.mine && sameName(x.name).startsWith(q))
      .sort((a, b) => Number(here.has(b.by)) - Number(here.has(a.by)) || a.name!.localeCompare(b.name!))
      .slice(0, 6)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at?.[1], at === null, people, messages, closedAt, caret])
  const complete = (x: Person) => {
    const start = caret - at![1].length
    const next = `${text.slice(0, start)}${x.name} ${text.slice(caret)}`
    const pos = start + x.name!.length + 1
    setText(next)
    setCaret(pos)
    setPick(0)
    requestAnimationFrame(() => {
      box.current?.focus()
      box.current?.setSelectionRange(pos, pos)
    })
  }
  const insert = (s: string) => {
    const t = box.current
    const a = t?.selectionStart ?? text.length
    const b = t?.selectionEnd ?? text.length
    setText(text.slice(0, a) + s + text.slice(b))
    setCaret(a + s.length)
    requestAnimationFrame(() => {
      t?.focus()
      t?.setSelectionRange(a + s.length, a + s.length)
    })
  }
  const stopEditing = () => {
    setEditing(null)
    setReply(null)
    setText('')
  }
  const submit = () => {
    const body = tidy(text)
    if (!body) return
    if (body.length > MAX_TEXT) return setError(`That’s ${body.length - MAX_TEXT} characters too long.`)
    withName(() => {
      if (Date.now() - sentAt.current < PAUSE_MS) return setError('A moment: one message per second.')
      sentAt.current = Date.now()
      setError('')
      const done = editing ? edit(store, editing, body) : send(store, site, body, reply?.ref ?? null)
      const was = { text, reply, editing }
      stopEditing()
      setEmoji(false)
      p.onStopped()
      stick.current = true
      done.catch((e) => {
        setError((e as Error).message)
        setText((t) => t || was.text)
        setReply(was.reply)
        setEditing(was.editing)
      })
      done
        .then((w) => w.saved)
        .catch((e) => setError(`Not saved: ${(e as Error).message}`))
    })
  }
  const keys = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return
    if (suggestions.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        return setPick((x) => (x + (e.key === 'ArrowDown' ? 1 : suggestions.length - 1)) % suggestions.length)
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        return complete(suggestions[Math.min(pick, suggestions.length - 1)])
      }
      if (e.key === 'Escape') return setClosedAt(caret)
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      submit()
    } else if (e.key === 'Escape' && (editing || reply)) stopEditing()
    else if (e.key === 'ArrowUp' && !text && !editing) {
      const last = messages.findLast((m) => m.mine)
      if (last) {
        e.preventDefault()
        startEdit(last)
      }
    }
  }
  const startEdit = (m: Message) => {
    setEditing(m)
    setReply(null)
    setText(m.text)
    requestAnimationFrame(() => box.current?.focus())
  }
  const startReply = (m: Message) => {
    setEditing((was) => {
      if (was) setText('')
      return null
    })
    setReply(m)
    requestAnimationFrame(() => box.current?.focus())
  }

  // ── reading ──
  const list = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const [below, setBelow] = useState(false)
  const [open, setOpen] = useState<string | null>(null) // the message whose actions show (touch)
  const [menu, setMenu] = useState<{ ref: string; kind: 'react' | 'more' } | null>(null)
  const [proof, setProof] = useState<string | null>(null)
  const [flash, setFlash] = useState<string | null>(null)
  const [note, setNote] = useState('')
  // what was unread when the room was opened keeps its line
  const [since] = useState(() => lastRead(site))
  const firstNew = since ? messages.find((m) => m.at > since && !m.mine)?.ref : undefined

  const toEnd = (smooth = false) => list.current?.scrollTo({ top: list.current.scrollHeight, behavior: smooth ? 'smooth' : 'instant' })
  const jump = useCallback((ref: string) => {
    const el = document.getElementById(`m-${ref}`)
    if (!el) return false
    stick.current = false
    // within the list only: the page itself stays put
    const l = list.current!
    l.scrollTo({ top: el.offsetTop - l.clientHeight / 3, behavior: 'smooth' })
    setFlash(ref)
    setTimeout(() => setFlash((f) => (f === ref ? null : f)), 2200)
    return true
  }, [])
  const newest = messages.at(-1)
  useLayoutEffect(() => {
    if (stick.current) toEnd()
  }, [messages, p.typing.length])
  const jumped = useRef('')
  useEffect(() => {
    if (p.target && jumped.current !== p.target && byRef.has(p.target) && jump(p.target)) jumped.current = p.target
  }, [p.target, byRef, jump])
  const seen = useCallback(() => {
    const l = list.current
    if (!l) return
    const end = l.scrollHeight - l.scrollTop - l.clientHeight < 60
    stick.current = end
    setBelow(!end)
    if (end && newest && !document.hidden) markRead(site, newest.at)
  }, [newest, site])
  useEffect(() => {
    seen()
    document.addEventListener('visibilitychange', seen)
    return () => document.removeEventListener('visibilitychange', seen)
  }, [seen])
  // unread count in the tab's title while it's in the background
  useEffect(() => {
    const title = document.title.replace(/^\(\d+\) /, '')
    const paint = () => {
      const n = document.hidden ? messages.filter((m) => m.at > lastRead(site) && !m.mine).length : 0
      document.title = n ? `(${n}) ${title}` : title
    }
    paint()
    document.addEventListener('visibilitychange', paint)
    return () => {
      document.removeEventListener('visibilitychange', paint)
      document.title = title
    }
  }, [messages, site])
  const unreadBelow = below ? messages.filter((m) => m.at > lastRead(site) && !m.mine).length : 0

  const tell = (s: string) => {
    setNote(s)
    setTimeout(() => setNote((x) => (x === s ? '' : x)), 2200)
  }
  const copyLink = async (m: Message) => {
    const r = await share(`A message on ${site}`, href.site(site, m.ref))
    if (r === 'copied') tell('Link copied')
    if (r === 'failed') tell('Couldn’t copy the link')
  }
  const toggle = (m: Message, e: string) => withName(() => void react(store, reacts, `${site}:${m.ref}`, e).catch((x) => setError((x as Error).message)))
  const remove = (m: Message) => void store.remove('posts', m.key).catch((x) => setError((x as Error).message))
  const choose = (f: () => void) => () => {
    setMenu(null)
    setOpen(null)
    f()
  }
  const typingNames = p.typing.map(names)

  const actions = (m: Message): ReactNode => (
    <div
      className={`rounded-lg absolute -top-4 right-2 z-20 border border-line bg-surface shadow-[0_8px_20px_-10px_rgba(20,16,30,0.4)] ${open === m.ref || menu?.ref === m.ref ? 'flex' : 'hidden'} group-focus-within:flex [@media(hover:hover)]:group-hover:flex`}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="relative">
        <button type="button" className={icon} aria-label="React" title="React" aria-expanded={menu?.ref === m.ref && menu.kind === 'react'} onClick={() => setMenu((x) => (x?.ref === m.ref && x.kind === 'react' ? null : { ref: m.ref, kind: 'react' }))}>☺</button>
        {menu?.ref === m.ref && menu.kind === 'react' && (
          <Popover onClose={() => setMenu(null)} className="right-0 top-full mt-1 flex">
            {MESSAGE_REACTIONS.map((e) => (
              <button key={e} type="button" aria-label={`React with ${e}`} className="grid h-10 w-9 place-items-center text-[19px] hover:bg-bg2" onClick={choose(() => toggle(m, e))}>{e}</button>
            ))}
          </Popover>
        )}
      </div>
      <button type="button" className={icon} onClick={choose(() => startReply(m))}>Reply</button>
      {m.mine && <button type="button" className={icon} onClick={choose(() => startEdit(m))}>Edit</button>}
      <div className="relative">
        <button type="button" className={icon} aria-label="More" title="More" aria-expanded={menu?.ref === m.ref && menu.kind === 'more'} onClick={() => setMenu((x) => (x?.ref === m.ref && x.kind === 'more' ? null : { ref: m.ref, kind: 'more' }))}>⋯</button>
        {menu?.ref === m.ref && menu.kind === 'more' && (
          <Popover onClose={() => setMenu(null)} className="right-0 top-full mt-1 w-[210px] py-1 text-[14.5px] [&>button:hover]:bg-bg2 [&>button]:block [&>button]:min-h-[40px] [&>button]:w-full [&>button]:px-3.5 [&>button]:text-left">
            <button type="button" onClick={choose(() => void navigator.clipboard.writeText(m.text).then(() => tell('Text copied'), () => tell('Couldn’t copy')))}>Copy text</button>
            <button type="button" onClick={choose(() => void copyLink(m))}>Share link to message</button>
            <button type="button" onClick={choose(() => setProof(m.ref))}>How it’s stored</button>
            {m.mine && <button type="button" className="text-danger" onClick={choose(() => remove(m))}>Delete</button>}
            {!m.mine && <button type="button" onClick={choose(() => hidePerson(m.by))}>Hide {names(m.by)} for me</button>}
            {p.moderator && <button type="button" className="text-danger" onClick={choose(() => void p.moderator!.moderate('posts', m.by, m.key).catch((x) => setError((x as Error).message)))}>Remove for everyone</button>}
          </Popover>
        )}
      </div>
    </div>
  )

  return (
    <div className="relative flex h-full min-h-0 flex-col bg-surface">
      {!status.online && status.replicas.length > 0 && (
        <p className="border-b border-warn/40 bg-warnSoft px-4 py-2 text-[13.5px] text-warnText" role="status">
          Not connected. You can keep writing: messages wait here and go out by themselves.
        </p>
      )}
      <div ref={list} onScroll={seen} data-lenis-prevent role="log" aria-label="Messages" className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3 pt-5 sm:px-4">
        {messages.length === 0 && (
          <div className="grid h-full place-items-center px-6 text-center">
            <div>
              <p className="font-display text-[1.3rem] font-semibold tracking-[-0.02em] text-ink">Nobody has written here yet.</p>
              <p className="mt-1.5 text-[15px] text-muted">Tell the maker what you liked, what broke, or what you’d build next.</p>
            </div>
          </div>
        )}
        {messages.map((m, i) => {
          const prev = messages[i - 1]
          const newDay = !prev || dayOf(prev.at) !== dayOf(m.at)
          const head = newDay || prev.by !== m.by || m.at - prev.at > 5 * 60_000 || Boolean(m.reply) || m.ref === firstNew
          const who = personOf(people, m.by)
          const quoted = m.reply ? byRef.get(m.reply) : undefined
          const forMe = !m.mine && (mentions(m.text, me?.name ?? null) || Boolean(quoted?.mine))
          const rs = reactions.get(`${site}:${m.ref}`) ?? []
          const big = onlyEmoji(m.text)
          return (
            <div key={m.ref}>
              {newDay && (
                <div className="my-3 flex items-center gap-3 text-[12.5px] font-semibold text-muted" role="separator">
                  <span className="h-px flex-1 bg-line" /> {dayLabel(m.at)} <span className="h-px flex-1 bg-line" />
                </div>
              )}
              {m.ref === firstNew && (
                <div className="my-2 flex items-center gap-3 text-[12.5px] font-semibold text-danger" role="separator">
                  <span className="h-px flex-1 bg-dangerLine" /> New
                </div>
              )}
              <article
                id={`m-${m.ref}`}
                onClick={(e) => {
                  if (!(e.target as HTMLElement).closest('a,button') && matchMedia('(hover: none)').matches) setOpen((o) => (o === m.ref ? null : m.ref))
                }}
                className={`group relative flex gap-3 px-2 py-[3px] transition-colors duration-500 ${head ? 'mt-2.5' : ''} ${flash === m.ref ? 'bg-warnSoft' : forMe ? 'bg-warnSoft shadow-[inset_2px_0_0_#d99b1c]' : 'hover:bg-bg2/70'}`}
              >
                <div className="w-9 shrink-0">
                  {head ? <Avatar p={who} /> : <time className="font-mono hidden pt-1 text-[10.5px] text-muted group-hover:block">{time(m.at)}</time>}
                </div>
                <div className="min-w-0 flex-1">
                  {m.reply && (
                    <button type="button" onClick={() => quoted && jump(quoted.ref)} disabled={!quoted} className="mb-0.5 flex max-w-full items-center gap-1.5 text-left text-[13px] text-muted hover:text-ink2">
                      <span aria-hidden className="shrink-0">↱</span>
                      {quoted ? <><strong className="shrink-0 font-semibold">{names(quoted.by)}</strong><span className="truncate">{oneLine(quoted.text)}</span></> : <em>a message that’s gone or hidden</em>}
                    </button>
                  )}
                  {head && (
                    <p className="flex flex-wrap items-baseline gap-x-2 text-[14.5px] leading-snug">
                      <Name p={who} />
                      <time dateTime={new Date(m.at).toISOString()} className="text-[12px] text-muted">{time(m.at)}</time>
                    </p>
                  )}
                  <div className={`whitespace-pre-wrap break-words text-ink ${big ? 'text-[2.1rem] leading-tight' : 'text-[15.5px] leading-[1.5]'}`}>
                    <Text text={m.text} me={me?.name ?? null} />
                    {m.edited && <span className="ml-1.5 text-[12px] text-muted" title={`Edited ${new Date(m.signed).toLocaleString()}`}>(edited)</span>}
                  </div>
                  {(rs.length > 0 || m.saved !== undefined) && (
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <ReactionChips list={rs} names={names} onToggle={(e) => toggle(m, e)} />
                      <Saved m={m} online={status.online} />
                    </div>
                  )}
                  {proof === m.ref && <Proof key={m.signed} m={m} onClose={() => setProof(null)} />}
                </div>
                {actions(m)}
              </article>
            </div>
          )
        })}
      </div>
      {below && messages.length > 0 && (
        <button type="button" onClick={() => { stick.current = true; toEnd(true) }} className="absolute bottom-[116px] left-1/2 z-10 min-h-[36px] -translate-x-1/2 rounded-full border border-line bg-surface px-4 text-[13.5px] font-semibold text-ink shadow-[0_10px_24px_-12px_rgba(20,16,30,0.5)] hover:border-ink/30">
          {unreadBelow ? `${unreadBelow} new message${unreadBelow === 1 ? '' : 's'} ↓` : 'Latest ↓'}
        </button>
      )}
      {note && <p role="status" className="absolute bottom-[116px] right-4 z-20 bg-ink px-3 py-1.5 text-[13.5px] text-white">{note}</p>}

      {/* composer */}
      <div className="border-t border-line bg-surface px-3 pb-3 pt-1.5 sm:px-4">
        <p className="h-[20px] truncate text-[12.5px] text-muted" aria-live="polite">
          {typingNames.length === 0 ? '' : typingNames.length === 1 ? `${typingNames[0]} is typing…` : typingNames.length === 2 ? `${typingNames[0]} and ${typingNames[1]} are typing…` : 'Several people are typing…'}
        </p>
        {(reply || editing) && (
          <div className="mb-1.5 flex items-center justify-between gap-3 border-l-2 border-accent bg-bg2 px-3 py-1.5 text-[13.5px]">
            <span className="min-w-0 truncate text-ink2">
              {editing ? <strong>Editing your message</strong> : <><strong>Replying to {names(reply!.by)}</strong> <span className="text-muted">{oneLine(reply!.text, 70)}</span></>}
            </span>
            <button type="button" onClick={stopEditing} aria-label="Cancel" className="-my-1 grid h-9 w-9 shrink-0 place-items-center text-muted hover:text-ink">✕</button>
          </div>
        )}
        <div className="relative">
          {suggestions.length > 0 && (
            <ul role="listbox" aria-label="People" className="rounded-lg absolute bottom-full left-0 z-30 mb-1 w-[260px] max-w-full border border-line bg-surface py-1 shadow-[0_18px_40px_-16px_rgba(20,16,30,0.4)]">
              {suggestions.map((x, i) => (
                <li key={x.by} role="option" aria-selected={i === pick}>
                  <button type="button" onPointerDown={(e) => e.preventDefault()} onClick={() => complete(x)} className={`flex min-h-[40px] w-full items-center gap-2 px-3 text-left text-[14.5px] ${i === pick ? 'bg-accentSoft' : 'hover:bg-bg2'}`}>
                    <Avatar p={x} size={24} /> <Name p={x} />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="rounded-lg flex items-end gap-1 border border-line focus-within:border-accent">
            <div className="relative self-end">
              <button type="button" aria-label="Emoji" aria-expanded={emoji} onClick={() => setEmoji((x) => !x)} className="grid h-[46px] w-11 place-items-center text-[20px] hover:bg-bg2">😊</button>
              {emoji && (
                <Popover onClose={() => setEmoji(false)} className="bottom-full left-0 mb-2">
                  <EmojiGrid onPick={insert} />
                </Popover>
              )}
            </div>
            <textarea
              ref={box}
              rows={1}
              value={text}
              onChange={(e) => {
                setText(e.target.value)
                setCaret(e.target.selectionStart)
                setPick(0)
                setError('')
                if (e.target.value.trim()) p.onTyping()
              }}
              onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
              onKeyDown={keys}
              placeholder={me?.name ? `Message as ${me.name}` : 'Write a message'}
              aria-label="Message"
              data-lenis-prevent
              className="max-h-[160px] min-h-[46px] min-w-0 flex-1 resize-none bg-transparent py-[11px] text-[16px] leading-[1.5] outline-none"
            />
            <button type="button" onClick={submit} disabled={!text.trim()} className="m-1 min-h-[38px] shrink-0 self-end bg-accent px-4 text-[14.5px] font-semibold text-white hover:bg-accentHover disabled:opacity-40">
              {editing ? 'Save' : 'Send'}
            </button>
          </div>
        </div>
        <p className="mt-1.5 flex justify-between gap-3 text-[12.5px] text-muted">
          <span className={error ? 'text-danger' : ''} role={error ? 'alert' : undefined}>{error || 'Public, signed by your browser. Never post secrets.'}</span>
          {text.length > MAX_TEXT - 300 && <span className={`font-mono shrink-0 ${text.length > MAX_TEXT ? 'text-danger' : ''}`}>{text.length}/{MAX_TEXT}</span>}
        </p>
      </div>
    </div>
  )
}
