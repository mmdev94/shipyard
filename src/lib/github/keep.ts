// Keeps the visitor's GitHub token in this browser between visits — only when
// they pick a number of days, and only encrypted. The key is an AES-GCM key the
// browser generates as non-extractable and holds in IndexedDB: the page can ask
// it to encrypt and decrypt, but its bytes can't be read out or exported.
// localStorage holds the encrypted token, when to delete it, and whose it is
// (so the nav can say "connected" before anything is decrypted). Script running
// on this page could still ask the key to decrypt — just as it could read the
// token from memory — so this is "encrypted at rest", and the copy says no more.
//
// Everything the browser provides is passed in, so the unit tests run this in
// Node with a Map for localStorage and for IndexedDB.
import type { Viewer } from './client.ts'

/** localStorage: the encrypted token, when it's deleted, and whose it is */
export const RECORD_KEY = 'shipyard:github'
/** localStorage: how long the visitor last chose to stay connected (a plain preference, not a secret; 0 = this tab) */
export const PREF_KEY = 'shipyard:keep-days'
export const MAX_DAYS = 90
export const DAY = 86_400_000

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

/** Where the CryptoKey lives (IndexedDB in the browser: it can hold a CryptoKey without exposing it). */
export interface KeyStore {
  get(): Promise<CryptoKey | undefined>
  put(key: CryptoKey): Promise<void>
  delete(): Promise<void>
}

export interface Kept {
  token: string
  viewer: Viewer
  /** when it's deleted (ms since 1970) */
  until: number
  /** how many days the visitor chose (null in a copy that didn't record it) */
  days: number | null
}

/** The kept copy's plain parts: enough to say who is connected and until when, without decrypting. */
export type Peek = Omit<Kept, 'token'>

/** The kept copy can't be decrypted (its key is gone, or the record was changed). */
export class Unreadable extends Error {
  constructor() {
    super('The token kept in this browser can’t be read.')
    this.name = 'Unreadable'
  }
}

/** IndexedDB didn't answer in time: nothing is known about the kept copy, so it isn't deleted. */
export class NoAnswer extends Error {
  constructor() {
    super('This browser’s storage didn’t answer.')
    this.name = 'NoAnswer'
  }
}

export interface Keeper {
  /** null when nothing is kept; 'broken' when something is, but not in a shape this version reads */
  peek(): Peek | null | 'broken'
  /** the stored string as it is now (to tell whether another tab changed it) */
  raw(): string | null
  /** encrypts and keeps it, making the key first if there is none */
  save(k: Kept): Promise<void>
  /** decrypts the kept copy; null when there is none, Unreadable when it can't be, NoAnswer when IndexedDB doesn't answer */
  load(): Promise<Kept | null>
  /** deletes the kept copy and its key (a new key is made next time) */
  forget(): Promise<void>
  /** GitHub may report a new avatar or a renamed account: updates the plain part, nothing re-encrypted */
  setViewer(v: Viewer): void
  /** whether this browser can keep a token at all (private windows and old browsers may not) */
  canKeep(): Promise<boolean>
}

interface Rec {
  v: 1
  iv: string
  data: string
  until: number
  days?: number
  viewer: Viewer
}

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
// the expiry is bound to the ciphertext: editing it in storage makes the copy unreadable, not longer-lived
const aad = (until: number) => new TextEncoder().encode(`shipyard:github:v1:${until}`)
const plainViewer = (v: Viewer): Viewer => ({ login: String(v.login), avatar_url: String(v.avatar_url ?? ''), html_url: String(v.html_url ?? '') })

const plain = (r: Rec): Peek => ({ viewer: plainViewer(r.viewer), until: r.until, days: Number.isInteger(r.days) && r.days! > 0 ? r.days! : null })

function parse(raw: string | null): Rec | null | 'broken' {
  if (raw == null) return null
  try {
    const r = JSON.parse(raw) as Partial<Rec> | null
    if (r && r.v === 1 && typeof r.iv === 'string' && typeof r.data === 'string' && Number.isFinite(r.until) && typeof r.viewer?.login === 'string') return r as Rec
  } catch {
    /* not JSON */
  }
  return 'broken'
}

export function makeKeeper(storage: StorageLike, keys: KeyStore, subtle: SubtleCrypto, random: (n: number) => Uint8Array<ArrayBuffer> = (n) => crypto.getRandomValues(new Uint8Array(n))): Keeper {
  // reading never throws: blocked storage reads as "nothing kept"
  const raw = () => {
    try {
      return storage.getItem(RECORD_KEY)
    } catch {
      return null
    }
  }
  const read = () => parse(raw())
  return {
    peek() {
      const r = read()
      return r === null || r === 'broken' ? r : plain(r)
    },
    raw,
    async save({ token, viewer, until, days }) {
      let key = await keys.get()
      if (!key) {
        key = (await subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])) as CryptoKey
        await keys.put(key)
      }
      const iv = random(12)
      const data = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(until) }, key, new TextEncoder().encode(token)))
      const rec: Rec = { v: 1, iv: b64(iv), data: b64(data), until, ...(days ? { days } : {}), viewer: plainViewer(viewer) }
      storage.setItem(RECORD_KEY, JSON.stringify(rec))
    },
    async load() {
      const r = read()
      if (r === null) return null
      if (r === 'broken') throw new Unreadable()
      const key = await keys.get()
      if (!key) throw new Unreadable()
      let bytes: ArrayBuffer
      try {
        bytes = await subtle.decrypt({ name: 'AES-GCM', iv: unb64(r.iv), additionalData: aad(r.until) }, key, unb64(r.data))
      } catch {
        throw new Unreadable()
      }
      return { token: new TextDecoder().decode(bytes), ...plain(r) }
    },
    async forget() {
      // the stored copy goes first and at once (synchronously): a refresh right after can't bring it back
      try {
        storage.removeItem(RECORD_KEY)
      } catch {
        /* storage blocked: nothing was kept there */
      }
      try {
        await keys.delete()
      } catch {
        /* no key store: nothing to delete */
      }
    },
    setViewer(v) {
      const r = read()
      if (r === null || r === 'broken') return
      try {
        storage.setItem(RECORD_KEY, JSON.stringify({ ...r, viewer: plainViewer(v) }))
      } catch {
        /* the old name stays until the next connect */
      }
    },
    async canKeep() {
      try {
        storage.getItem(RECORD_KEY)
        if (typeof subtle?.encrypt !== 'function') return false
        await keys.get()
        return true
      } catch {
        return false
      }
    },
  }
}

/**
 * The key, in IndexedDB: database "shipyard", store "keys", entry "github".
 * An IndexedDB that never answers (an old Safari's first open could hang)
 * mustn't hold up the page: after `wait` ms it counts as no answer, and a
 * connection that opens later is closed again.
 */
export function idbKeys(idb: IDBFactory, wait = 3000): KeyStore {
  const open = () =>
    new Promise<IDBDatabase>((resolve, reject) => {
      const req = idb.open('shipyard', 1)
      let gaveUp = false
      const timer = setTimeout(() => {
        gaveUp = true
        reject(new NoAnswer())
      }, wait)
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains('keys')) req.result.createObjectStore('keys')
      }
      req.onsuccess = () => {
        clearTimeout(timer)
        if (gaveUp) req.result.close()
        else resolve(req.result)
      }
      req.onerror = () => {
        clearTimeout(timer)
        reject(req.error ?? new Error('IndexedDB refused'))
      }
      req.onblocked = () => {
        clearTimeout(timer)
        gaveUp = true
        reject(new Error('IndexedDB is busy in another tab'))
      }
    })
  const run = async <T>(mode: IDBTransactionMode, job: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    const db = await open()
    try {
      return await new Promise<T>((resolve, reject) => {
        const tx = db.transaction('keys', mode)
        const req = job(tx.objectStore('keys'))
        tx.oncomplete = () => resolve(req.result)
        tx.onerror = () => reject(tx.error ?? req.error ?? new Error('IndexedDB failed'))
        tx.onabort = () => reject(tx.error ?? new Error('IndexedDB aborted'))
      })
    } finally {
      db.close()
    }
  }
  return {
    get: () => run('readonly', (s) => s.get('github') as IDBRequest<CryptoKey | undefined>),
    put: (key) => run('readwrite', (s) => s.put(key, 'github')).then(() => undefined),
    delete: () => run('readwrite', (s) => s.delete('github')).then(() => undefined),
  }
}

/** This browser's keeper, or null where there's no localStorage, IndexedDB or WebCrypto to keep it with. */
export function browserKeeper(): Keeper | null {
  try {
    if (typeof localStorage === 'undefined' || typeof indexedDB === 'undefined' || !globalThis.crypto?.subtle) return null
    return makeKeeper(localStorage, idbKeys(indexedDB), globalThis.crypto.subtle)
  } catch {
    // reading `localStorage` itself throws where site data is blocked
    return null
  }
}

// ── the visitor's choice: how long to stay connected ────────────────────────

/** "30" → 30; anything but whole days from 1 to MAX_DAYS → null. */
export function parseDays(text: string): number | null {
  const t = text.trim()
  if (!/^\d{1,3}$/.test(t)) return null
  const n = Number(t)
  return n >= 1 && n <= MAX_DAYS ? n : null
}

/** The last choice in this browser: 0 = this tab only (the default), else days. */
export function keepPref(storage: StorageLike | null = safeLocalStorage()): number {
  try {
    const v = storage?.getItem(PREF_KEY)
    return v == null ? 0 : (parseDays(v) ?? 0)
  } catch {
    return 0
  }
}

/** The last choice in this browser, or `first` when it has never chosen (a first connect starts from 15 days). */
export function keepPrefOr(first: number, storage: StorageLike | null = safeLocalStorage()): number {
  try {
    return storage?.getItem(PREF_KEY) == null ? first : keepPref(storage)
  } catch {
    return first
  }
}

export function setKeepPref(days: number | null, storage: StorageLike | null = safeLocalStorage()): void {
  try {
    storage?.setItem(PREF_KEY, String(days && days > 0 ? days : 0))
  } catch {
    /* storage blocked: the form starts from "this tab" next time */
  }
}

function safeLocalStorage(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/** "Sat 20 Dec, 14:05" (in the visitor's own date and time format). */
export function untilText(ms: number, locale?: string | string[]): string {
  const d = new Date(ms)
  return `${d.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' })}, ${d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}`
}
