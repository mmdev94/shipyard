// The chat on each site's page. Everything is a signed entry in Shipyard's own
// storage (shipyard-store); this file turns entries into rooms, people and
// reactions. Anyone can store anything, so whatever isn't exactly the shape
// below is left out.
//
//   people  me                     { n: name, a: avatar }          one per person
//   posts   <site>:<id>            { x: text, r?: reply ref, e?: 1 }
//   reacts  <site>[:<ref>]         ["🔥", …]                       one per person and target
//   here    now                    { s: site, y?: 1 }              who is looking, who is typing
//   sites   <site>                 1                               a site someone added
//
// All of them are "own" collections: a key belongs to whoever signed it, so
// nobody can edit, delete or react as somebody else.

export interface Row {
  key: string
  value: unknown
  at: number
  by: string
  mine: boolean
  id: string
  /** how many replicas confirmed it; only for what this page wrote */
  saved?: number
}

export const COLLECTIONS = { people: 'own', posts: 'own', reacts: 'own', here: 'own', sites: 'own', pictures: 'own' } as const
export const MAX_TEXT = 2000
export const SITE_REACTIONS: [string, string][] = [
  ['🔥', 'Love it'],
  ['👍', 'Works well'],
  ['💡', 'I have an idea'],
  ['🐛', 'Found a bug'],
  ['🎨', 'Design could improve'],
]
export const MESSAGE_REACTIONS = ['👍', '❤️', '😂', '🔥', '🎉', '😮', '💡', '🐛']
export const AVATARS = ['🦊', '🐼', '🐸', '🐙', '🦉', '🐳', '🐝', '🦄', '🐯', '🐧', '🦖', '🐢', '🚀', '🛸', '⚓', '🧭', '🌋', '🌙', '⚡', '🍀', '🎲', '🎧', '🧠', '🤖']

// ── sites ────────────────────────────────────────────────────────────────────

/** The first part of an ms.computer address: taodrop-x2274. */
const SITE = /^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?-[a-z]\d{4}$/
export const isSite = (s: string) => SITE.test(s)
export const siteUrl = (site: string) => `https://${site}.ms.computer`

/** Reads what someone pasted: an address, with or without https, or the name alone. */
export function siteFrom(text: string): string | null {
  const m = /^(?:https?:\/\/)?([a-z0-9-]+)(?:\.ms\.computer)?(?:[/?#].*)?$/i.exec(text.trim())
  const site = m?.[1].toLowerCase() ?? ''
  return isSite(site) ? site : null
}
export const siteTitle = (site: string) =>
  site
    .replace(/-[a-z]\d{4}$/, '')
    .split('-')
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(' ')

// ── people ───────────────────────────────────────────────────────────────────

const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz'
const tags = new Map<string, string>()
/** Twelve characters of someone's key, easy to read out. The name is theirs to pick; this isn't. */
export function idOfPerson(by: string): string {
  const had = tags.get(by)
  if (had) return had
  let out = ''
  try {
    const raw = atob(by.replace(/-/g, '+').replace(/_/g, '/'))
    let bits = 0
    let n = 0
    for (let i = 1; i < raw.length && out.length < 12; i++) {
      n = (n << 8) | raw.charCodeAt(i)
      bits += 8
      while (bits >= 5 && out.length < 12) {
        bits -= 5
        out += ALPHABET[(n >> bits) & 31]
      }
      n &= (1 << bits) - 1
    }
  } catch {
    out = ''
  }
  if (out.length < 12) out = '0'.repeat(12)
  if (tags.size > 5000) tags.clear()
  tags.set(by, out)
  return out
}
/** What's shown next to a name. */
export const shortId = (by: string) => idOfPerson(by).slice(0, 5)

const NAME = /^[\p{L}\p{N}](?:[\p{L}\p{N}_-]{0,18}[\p{L}\p{N}])$/u
const RESERVED = new Set(['admin', 'administrator', 'moderator', 'mod', 'shipyard', 'mscomputer', 'ms-computer', 'ms_computer', 'system', 'official', 'everyone', 'here'])
export const sameName = (n: string) => n.normalize('NFKC').toLowerCase()

/** Why a name can't be used, or null. */
export function nameProblem(raw: string): string | null {
  const n = raw.normalize('NFKC').trim()
  if (n.length < 2) return 'At least 2 characters.'
  if (n.length > 20) return 'At most 20 characters.'
  if (!NAME.test(n)) return 'Letters, numbers, - and _ only, starting and ending with a letter or number.'
  if (RESERVED.has(sameName(n))) return 'That name is reserved.'
  return null
}

export interface Person {
  by: string
  id: string
  name: string | null
  avatar: string
  mine: boolean
}
const hash = (s: string) => [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7)
export const hue = (by: string) => hash(idOfPerson(by)) % 360
const defaultAvatar = (by: string) => AVATARS[hash(by) % AVATARS.length]

export function peopleFrom(rows: Row[]): Map<string, Person> {
  const out = new Map<string, Person>()
  for (const r of rows) {
    if (r.key !== 'me' || !r.value || typeof r.value !== 'object') continue
    const { n, a } = r.value as { n?: unknown; a?: unknown }
    const name = typeof n === 'string' && !nameProblem(n) ? n.normalize('NFKC').trim() : null
    out.set(r.by, { by: r.by, id: idOfPerson(r.by), name, avatar: typeof a === 'string' && AVATARS.includes(a) ? a : defaultAvatar(r.by), mine: r.mine })
  }
  return out
}
export const personOf = (people: Map<string, Person>, by: string): Person => people.get(by) ?? { by, id: idOfPerson(by), name: null, avatar: defaultAvatar(by), mine: false }
export const label = (p: Person) => p.name ?? `guest-${p.id.slice(0, 5)}`
/** Someone else already goes by this name. Two people can still pick it at the same moment; the ID next to it tells them apart. */
export const nameTaken = (people: Map<string, Person>, name: string, me: string) => [...people.values()].some((p) => p.by !== me && p.name !== null && sameName(p.name) === sameName(name.trim()))

// ── messages ─────────────────────────────────────────────────────────────────

export interface Message {
  /** names the message everywhere: in replies, reactions and links */
  ref: string
  site: string
  /** the key it's stored under */
  key: string
  by: string
  text: string
  at: number
  /** when this version was signed */
  signed: number
  edited: boolean
  reply: string | null
  mine: boolean
  saved?: number
}

const ID = /^[0-9a-z]{9}[0-9a-z]{6}$/
const REF = /^[0-9a-z]{15}\.[0-9a-hjkmnp-tv-z]{12}$/
export function newId(now = Date.now()): string {
  const rand = [...crypto.getRandomValues(new Uint8Array(6))].map((b) => (b % 36).toString(36)).join('')
  return Math.max(0, Math.floor(now)).toString(36).padStart(9, '0').slice(-9) + rand
}
export const isRef = (s: string) => REF.test(s)
export const refOf = (id: string, by: string) => `${id}.${idOfPerson(by)}`

/** Control characters and the ones that reverse or hide text are dropped; long blank runs are squeezed. */
export function tidy(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f​‎‏‪-‮⁠-⁩﻿]/g, '')
    .replace(/[^\S\n]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/(\p{M}{4})\p{M}+/gu, '$1')
    .trim()
}

export function messageFrom(r: Row): Message | null {
  const i = r.key.indexOf(':')
  const site = r.key.slice(0, i)
  const id = r.key.slice(i + 1)
  if (i < 0 || !isSite(site) || !ID.test(id) || !r.value || typeof r.value !== 'object') return null
  const v = r.value as { x?: unknown; r?: unknown; e?: unknown }
  if (typeof v.x !== 'string' || v.x.length > MAX_TEXT * 2) return null
  const text = tidy(v.x)
  if (!text) return null
  // The time in the key can't make a message newer than its signature says.
  const made = parseInt(id.slice(0, 9), 36)
  return {
    ref: refOf(id, r.by),
    site,
    key: r.key,
    by: r.by,
    text,
    at: Math.min(made, r.at),
    signed: r.at,
    edited: v.e === 1,
    reply: typeof v.r === 'string' && isRef(v.r) ? v.r : null,
    mine: r.mine,
    saved: r.saved,
  }
}

/** Every room's messages, oldest first. */
export function roomsFrom(rows: Row[]): Map<string, Message[]> {
  const out = new Map<string, Message[]>()
  for (const r of rows) {
    const m = messageFrom(r)
    if (!m) continue
    const list = out.get(m.site)
    if (list) list.push(m)
    else out.set(m.site, [m])
  }
  for (const list of out.values()) list.sort((a, b) => a.at - b.at || (a.ref < b.ref ? -1 : 1))
  return out
}

// ── reactions ────────────────────────────────────────────────────────────────

export interface Reaction {
  emoji: string
  by: string[]
  mine: boolean
}
const SITE_SET = new Set(SITE_REACTIONS.map(([e]) => e))
const MESSAGE_SET = new Set(MESSAGE_REACTIONS)

/** target ("site" or "site:ref") → its reactions. One person counts once per emoji. */
export function reactionsFrom(rows: Row[], hidden: ReadonlySet<string> = new Set()): Map<string, Reaction[]> {
  const out = new Map<string, Map<string, Reaction>>()
  for (const r of rows) {
    if (hidden.has(r.by) || !Array.isArray(r.value)) continue
    const i = r.key.indexOf(':')
    const site = i < 0 ? r.key : r.key.slice(0, i)
    if (!isSite(site) || (i >= 0 && !isRef(r.key.slice(i + 1)))) continue
    const allowed = i < 0 ? SITE_SET : MESSAGE_SET
    for (const e of new Set(r.value.slice(0, 16))) {
      if (typeof e !== 'string' || !allowed.has(e)) continue
      let t = out.get(r.key)
      if (!t) out.set(r.key, (t = new Map()))
      const had = t.get(e)
      if (had) {
        had.by.push(r.by)
        had.mine ||= r.mine
      } else t.set(e, { emoji: e, by: [r.by], mine: r.mine })
    }
  }
  const order = (key: string) => (key.includes(':') ? MESSAGE_REACTIONS : SITE_REACTIONS.map(([e]) => e))
  return new Map([...out].map(([k, t]) => [k, order(k).flatMap((e) => t.get(e) ?? [])]))
}
/** My reactions to a target after toggling one; null when none are left. */
export function toggled(rows: Row[], target: string, emoji: string): string[] | null {
  const mine = rows.find((r) => r.mine && r.key === target)?.value
  const had = Array.isArray(mine) ? mine.filter((e): e is string => typeof e === 'string') : []
  const next = had.includes(emoji) ? had.filter((e) => e !== emoji) : [...had, emoji]
  return next.length ? next : null
}

// ── who's here ───────────────────────────────────────────────────────────────

export const BEAT_MS = 30_000
const HERE_MS = 70_000
const TYPING_MS = 7_000
export function hereFrom(rows: Row[], site: string, now: number): { here: string[]; typing: string[] } {
  const here: string[] = []
  const typing: string[] = []
  for (const r of rows) {
    if (r.key !== 'now' || !r.value || typeof r.value !== 'object') continue
    const v = r.value as { s?: unknown; y?: unknown }
    if (v.s !== site || now - r.at > HERE_MS) continue
    here.push(r.by)
    if (v.y === 1 && !r.mine && now - r.at < TYPING_MS) typing.push(r.by)
  }
  return { here, typing }
}

// ── text ─────────────────────────────────────────────────────────────────────

export type Part = { t: 'text' | 'code'; s: string } | { t: 'link'; s: string; href: string } | { t: 'at'; s: string; name: string }
const PARTS = /(`[^`\n]+`)|(https?:\/\/[^\s<>"'`]+)|((?<![\p{L}\p{N}_@])@[\p{L}\p{N}](?:[\p{L}\p{N}_-]{0,18}[\p{L}\p{N}]))/gu
/** Text, links, `code` and @names. Nothing here is ever HTML. */
export function parts(text: string): Part[] {
  const out: Part[] = []
  let last = 0
  for (const m of text.matchAll(PARTS)) {
    let s = m[0]
    if (m[2]) {
      // the full stop or bracket after a link isn't part of it
      s = s.replace(/[.,;:!?\])}]+$/, '')
      try {
        const u = new URL(s)
        if (u.username || u.password) continue
      } catch {
        continue
      }
    }
    if (m.index > last) out.push({ t: 'text', s: text.slice(last, m.index) })
    if (m[1]) out.push({ t: 'code', s: s.slice(1, -1) })
    else if (m[2]) out.push({ t: 'link', s, href: new URL(s).href })
    else out.push({ t: 'at', s, name: s.slice(1) })
    last = m.index + s.length
  }
  if (last < text.length) out.push({ t: 'text', s: text.slice(last) })
  return out
}
export const mentions = (text: string, name: string | null) => name !== null && parts(text).some((p) => p.t === 'at' && sameName(p.name) === sameName(name))
/** A message of one to three emoji is shown large. */
export const onlyEmoji = (text: string) => /^(?:\p{Extended_Pictographic}(?:\p{Emoji_Modifier}|️|‍\p{Extended_Pictographic})*\s*){1,3}$/u.test(text)

export interface Summary {
  messages: number
  people: number
  last: Message | null
}
export const summary = (list: Message[] | undefined, hidden: ReadonlySet<string> = new Set()): Summary => {
  const shown = (list ?? []).filter((m) => !hidden.has(m.by))
  return { messages: shown.length, people: new Set(shown.map((m) => m.by)).size, last: shown.at(-1) ?? null }
}
