import { gsap, reduced } from '../../lib/motion'
import { useEffect, useRef, type ReactNode } from 'react'
import { placeOf } from '../../lib/directory.ts'
import { href } from '../../lib/route'
import { hue, label, parts, sameName, shortId, siteFrom, type Person, type Reaction } from '../../lib/talk.ts'

export function Avatar({ p, size = 36 }: { p: Person; size?: number }) {
  return (
    <span
      aria-hidden
      className="inline-grid shrink-0 select-none place-items-center rounded-full"
      style={{ width: size, height: size, fontSize: size * 0.55, lineHeight: 1, background: `hsl(${hue(p.by)} 75% 92%)`, boxShadow: `inset 0 0 0 1px hsl(${hue(p.by)} 45% 80%)` }}
    >
      {p.avatar}
    </span>
  )
}

/** A name and the part of the key that tells two people with the same name apart. */
export function Name({ p, className = '' }: { p: Person; className?: string }) {
  return (
    <span className={`min-w-0 ${className}`} title={`ID ${p.id}. Names are picked by their owners; the ID comes from their key and can’t be picked.`}>
      <span className="font-semibold" style={{ color: `hsl(${hue(p.by)} 60% 34%)` }}>{label(p)}</span>
      {p.name && <span className="font-mono ml-1 text-[11.5px] text-muted">#{shortId(p.by)}</span>}
      {p.mine && <span className="ml-1.5 rounded-full bg-accentSoft px-1.5 py-px text-[11px] font-semibold text-accent2">you</span>}
    </span>
  )
}

/** A message's text: links, code and names, built as elements — never as HTML. */
export function Text({ text, me }: { text: string; me: string | null }) {
  return (
    <>
      {parts(text).map((p, i) => {
        if (p.t === 'code') return <code key={i} className="font-mono bg-bg2 px-1 py-0.5 text-[0.9em]">{p.s}</code>
        if (p.t === 'at') return <span key={i} className={`font-semibold ${me && sameName(me) === sameName(p.name) ? 'bg-warnSoft px-0.5 text-ink' : 'text-accent2'}`}>{p.s}</span>
        if (p.t === 'link') {
          const site = /^https:\/\/[a-z0-9-]+\.ms\.computer\/?$/.test(p.href) ? siteFrom(p.href) : null
          return (
            <span key={i}>
              <a href={p.href} target="_blank" rel="noopener noreferrer nofollow ugc" className="break-all text-accent2 underline underline-offset-2 hover:text-accent">{p.s}</a>
              {site && <a href={href.site(site)} className="ml-1 text-[12px] font-semibold text-accent hover:underline">{placeOf(site).title} chat</a>}
            </span>
          )
        }
        return <span key={i}>{p.s}</span>
      })}
    </>
  )
}

/** One reaction: its emoji pops when its count changes. */
function Chip({ r, names, onToggle, size }: { r: Reaction; names: (by: string) => string; onToggle: (emoji: string) => void; size: 'sm' | 'lg' }) {
  const face = useRef<HTMLSpanElement>(null)
  const count = r.by.length
  const was = useRef(count)
  useEffect(() => {
    if (was.current === count) return
    const up = count > was.current
    was.current = count
    if (!face.current || reduced()) return
    gsap.fromTo(face.current, { scale: up ? 1.6 : 0.7, rotation: up ? -12 : 0 }, { scale: 1, rotation: 0, duration: 0.7, ease: 'elastic.out(1, 0.4)' })
  }, [count])
  return (
    <button
      type="button"
      aria-pressed={r.mine}
      aria-label={`${r.emoji}, ${count}${r.mine ? ', including you' : ''}`}
      title={`${r.by.slice(0, 8).map(names).join(', ')}${count > 8 ? ` and ${count - 8} more` : ''}`}
      onClick={() => onToggle(r.emoji)}
      className={`inline-flex items-center gap-1 rounded-full border transition-colors ${size === 'lg' ? 'min-h-[40px] px-3 text-[15px]' : 'min-h-[28px] px-2 text-[13px]'} ${r.mine ? 'border-accent bg-accentSoft text-accent2' : 'border-line bg-surface text-ink2 hover:border-ink/30'}`}
    >
      <span ref={face} aria-hidden className="inline-block">{r.emoji}</span>
      <span className="font-semibold tabular-nums">{count}</span>
    </button>
  )
}

export function ReactionChips({ list, names, onToggle, size = 'sm' }: { list: Reaction[]; names: (by: string) => string; onToggle: (emoji: string) => void; size?: 'sm' | 'lg' }) {
  return (
    <>
      {list.map((r) => (
        <Chip key={r.emoji} r={r} names={names} onToggle={onToggle} size={size} />
      ))}
    </>
  )
}

const EMOJI = '😀 😄 😂 🤣 😊 😍 🤩 😎 🤔 🤨 😮 😱 😢 😭 😅 🙃 😴 🤯 🥳 😇 👍 👎 👏 🙌 🙏 💪 👀 🫡 🤝 ✌️ 👋 🤞 ❤️ 💜 💙 💚 🔥 ✨ ⭐ 🎉 🚀 💡 🐛 🎨 ✅ ❌ ⚠️ ❓ 💯 🏆 🎯 🧠 🤖 👾 🦄 🐙 🐳 ☕ 🍕 🌙 ⚡ 🔧 📦 🔗'.split(' ')
export function EmojiGrid({ onPick }: { onPick: (e: string) => void }) {
  return (
    <div className="grid w-[288px] max-w-[84vw] grid-cols-8 gap-0.5 p-2">
      {EMOJI.map((e) => (
        <button key={e} type="button" aria-label={`Insert ${e}`} onClick={() => onPick(e)} className="grid h-8 place-items-center text-[19px] leading-none hover:bg-bg2">
          {e}
        </button>
      ))}
    </div>
  )
}

/** Closes on a click outside or Escape. */
export function Popover({ onClose, className = '', children }: { onClose: () => void; className?: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (!box.current?.parentElement?.contains(e.target as Node)) close.current()
    }
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        close.current()
      }
    }
    document.addEventListener('pointerdown', down)
    document.addEventListener('keydown', esc, true)
    return () => {
      document.removeEventListener('pointerdown', down)
      document.removeEventListener('keydown', esc, true)
    }
  }, [])
  return (
    <div ref={box} className={`rounded-lg absolute z-30 border border-line bg-surface shadow-[0_18px_40px_-16px_rgba(20,16,30,0.4)] ${className}`}>
      {children}
    </div>
  )
}

/** Copies, or hands the link to the phone's share sheet. */
export async function share(title: string, path: string): Promise<'shared' | 'copied' | 'failed'> {
  const url = `${location.origin}${path}`
  const phone = typeof navigator.share === 'function' && matchMedia('(pointer: coarse)').matches
  try {
    if (phone) {
      await navigator.share({ title, url })
      return 'shared'
    }
    await navigator.clipboard.writeText(url)
    return 'copied'
  } catch (e) {
    return (e as Error).name === 'AbortError' ? 'shared' : 'failed'
  }
}
