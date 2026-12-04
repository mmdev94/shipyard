// A GitHub API client for the token the visitor pastes.
//
// GitHub's OAuth endpoints (github.com/login/...) send no CORS headers, so a
// static page can't finish an OAuth or device-code login without a server —
// and ms.computer apps have no secrets and no outbound network. api.github.com
// does allow an Authorization header from any origin, so a fine-grained token
// pasted by the user works. By default it lives only in this module's variable
// and is gone on refresh. If the visitor picks a number of days instead, an
// encrypted copy is kept in this browser until then (./keep.ts), and the
// site's other tabs follow it. Never in cookies, the URL, logs or reports. The
// page's Content-Security-Policy only allows network calls to GitHub and
// ms.computer sites.
import { useSyncExternalStore } from 'react'
import { clearActivity, logActivity } from './activity.ts'
import { browserKeeper, DAY, MAX_DAYS, NoAnswer, RECORD_KEY, type Keeper } from './keep.ts'

export interface Viewer {
  login: string
  avatar_url: string
  html_url: string
}

export interface Session {
  token: string
  viewer: Viewer
  /** when the copy kept in this browser is deleted; null = this tab only */
  until: number | null
  /** the days chosen; null = this tab only */
  days: number | null
  /** days were chosen, but this browser couldn't keep it, so it stays in this tab */
  fellBack?: boolean
}

/**
 * Why the last session ended: on its own (GitHub refused the token, the chosen
 * days ran out, the kept copy couldn't be read, or the browser's storage didn't
 * answer, so the kept copy couldn't be used this time) or by Disconnect.
 */
export interface Notice {
  why: 'expired' | 'ended' | 'unreadable' | 'noAnswer' | 'signedOut'
  /** the days that ran out ('ended') */
  days: number | null
  at: number
}

/** The ones that happened on their own: said again above the connect form until the next connect. */
export const endedOnItsOwn = (n: Notice | null): n is Notice => Boolean(n && n.why !== 'signedOut')

interface State {
  session: Session | null
  /** a kept copy is being decrypted (at start-up, or after another tab changed it) */
  restoring: boolean
  notice: Notice | null
}

let state: State = { session: null, restoring: false, notice: null }
const listeners = new Set<() => void>()
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}
function set(next: Partial<State>) {
  state = { ...state, ...next }
  listeners.forEach((l) => l())
}

export const useSession = (): Session | null => useSyncExternalStore(subscribe, () => state.session)
export const useRestoring = (): boolean => useSyncExternalStore(subscribe, () => state.restoring)
export const useNotice = (): Notice | null => useSyncExternalStore(subscribe, () => state.notice)
export const currentToken = (): string | null => state.session?.token ?? null
/** The same, outside React (and in the tests). */
export const sessionState = (): Readonly<State> => state

let keeper: Keeper | null = null
let canKeep: Promise<boolean> | null = null
/** Which keeper holds kept copies: the browser's (set at start-up below), a fake one in tests, or none. */
export function setKeeper(k: Keeper | null): void {
  keeper = k
  canKeep = null
}

/** Whether this browser can keep a token (IndexedDB and WebCrypto both work here). Asked once. */
export function canKeepHere(): Promise<boolean> {
  return (canKeep ??= keeper ? keeper.canKeep() : Promise.resolve(false))
}

// Bumped by everything that sets or drops the session, so a decrypt that
// finishes late can't overwrite what happened meanwhile.
let epoch = 0
let ready: Promise<void> = Promise.resolve()
/**
 * Settles once a kept copy is restored (or found unusable). Whatever reads the
 * token right after the page loads awaits it, so it doesn't go ahead without a
 * token that is about to appear.
 */
export const sessionReady = (): Promise<void> => ready

function start(session: Session) {
  epoch++
  set({ session, restoring: false, notice: null })
  checkTime()
}

/** The session ends on its own: drop it, delete the kept copy, say why. */
function end(why: 'expired' | 'ended' | 'unreadable', days: number | null = state.session?.days ?? null) {
  const s = state.session
  epoch++
  disarm()
  // a this-tab-only session has no copy here (connecting for this tab deleted any older one)
  if (!s || s.until != null) void keeper?.forget()
  set({ session: null, restoring: false, notice: { why, days, at: Date.now() } })
}

// Bumped by Disconnect: a token still being checked when it's pressed mustn't connect afterwards.
let signOuts = 0

/** Disconnect: drop the token, delete any kept copy at once, and clear this tab's activity log. */
export function signOut(): void {
  const had = Boolean(state.session)
  signOuts++
  epoch++
  disarm()
  void keeper?.forget()
  clearActivity()
  set({ session: null, restoring: false, notice: had ? { why: 'signedOut', days: null, at: Date.now() } : state.notice })
}

/**
 * GitHub answered 401 to a call made with this token. If it's the session's,
 * GitHub no longer accepts it (expired or revoked), so the session is over.
 * Calls made with another token (checking a new one) don't count.
 */
export function sessionRefused(token: string | null | undefined): void {
  if (token && state.session?.token === token) end('expired')
}

// ── the chosen days running out while a tab is open ─────────────────────────

let timer: ReturnType<typeof setTimeout> | undefined
// setTimeout fires at once for anything over 2^31-1 ms (24.8 days): longer waits go in steps
const LONGEST_WAIT = 2 ** 31 - 1

function disarm() {
  clearTimeout(timer)
  timer = undefined
}

/** Ends the session if its time is up, or sets a timer for then. */
export function checkTime(now = Date.now()): void {
  disarm()
  const until = state.session?.until
  if (until == null) return
  if (until <= now) return end('ended')
  timer = setTimeout(() => checkTime(), Math.min(until - now, LONGEST_WAIT))
  // in Node (the unit tests) a pending timer mustn't keep the process alive
  ;(timer as unknown as { unref?: () => void }).unref?.()
}

// ── restoring a kept copy ───────────────────────────────────────────────────

/**
 * A kept copy that can't be used. A session this tab connected for itself
 * stays (it never depended on the copy); any other ends, saying why.
 */
function lose(why: 'ended' | 'unreadable', days: number | null) {
  if (state.session && state.session.until == null) {
    void keeper?.forget()
    set({ restoring: false })
  } else end(why, days)
}

/**
 * Picks up the copy kept in this browser: at start-up (and then checks it with
 * GitHub in the background), and when another tab replaced it.
 */
export function restore({ verify = true, fetchImpl }: { verify?: boolean; fetchImpl?: FetchLike } = {}): Promise<void> {
  const k = keeper
  if (!k) return ready
  const peek = k.peek()
  if (peek === null) return ready
  if (peek === 'broken') {
    lose('unreadable', null)
    return ready
  }
  if (peek.until <= Date.now()) {
    lose('ended', peek.days)
    return ready
  }
  const run = ++epoch
  const raw = k.raw()
  set({ restoring: true })
  ready = (async () => {
    try {
      const kept = await k.load()
      if (run !== epoch) return
      if (!kept) return set({ restoring: false })
      start({ token: kept.token, viewer: kept.viewer, until: kept.until, days: kept.days })
    } catch (e) {
      if (run !== epoch) return
      // the browser's storage didn't answer: the copy may be fine, so it stays for the next visit,
      // and what waits for the restore goes ahead without it. Nothing can be kept on this visit either:
      // the form says so at once, instead of asking the same storage again.
      if (e instanceof NoAnswer) {
        canKeep = Promise.resolve(false)
        return set({ restoring: false, ...(state.session ? {} : { notice: { why: 'noAnswer', days: null, at: Date.now() } }) })
      }
      // only if it's still the copy that couldn't be read: another tab may have just replaced it
      if (k.raw() === raw) lose('unreadable', null)
      else set({ restoring: false })
    }
  })()
  if (verify) void ready.then(() => recheck(fetchImpl))
  return ready
}

/** Asks GitHub whether the restored token still works: a 401 ends it (in gh), no answer keeps it. */
async function recheck(fetchImpl?: FetchLike) {
  const s = state.session
  if (!s || s.until == null) return
  try {
    const v = await gh<Viewer>('GET', '/user', undefined, { token: s.token, fetchImpl })
    const viewer = { login: v.login, avatar_url: v.avatar_url, html_url: v.html_url }
    const now = state.session
    if (now?.token !== s.token || JSON.stringify(viewer) === JSON.stringify(now.viewer)) return
    // a new avatar or a renamed account: show and keep GitHub's answer
    set({ session: { ...now, viewer } })
    keeper?.setViewer(viewer)
  } catch {
    /* offline, or GitHub busy: keep it (a 401 was already handled) */
  }
}

/** Another tab changed the kept copy (`key` from its storage event): follow it. */
export function followOtherTab(key: string | null): void {
  if (!keeper || (key !== null && key !== RECORD_KEY)) return
  if (keeper.raw() === null) {
    // deleted there (Disconnect, or it ended): a session that came from it goes too
    const fromCopy = state.session?.until != null
    if (fromCopy || state.restoring) {
      epoch++
      if (fromCopy) disarm()
      set({ session: fromCopy ? null : state.session, restoring: false })
    }
    return
  }
  if (key === RECORD_KEY) void restore({ verify: false })
}

// ── calls ───────────────────────────────────────────────────────────────────

export class GhError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.name = 'GhError'
    this.status = status
  }
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>

const API = 'https://api.github.com'

/** Calls the GitHub REST API with the given token (or the session's). */
export async function gh<T = unknown>(
  method: string,
  path: string,
  body?: unknown,
  opts: { token?: string | null; fetchImpl?: FetchLike; allow404?: boolean; signal?: AbortSignal } = {},
): Promise<T> {
  // right after the page loads, the session's token may still be on its way
  if (opts.token === undefined) await sessionReady()
  const token = opts.token === undefined ? currentToken() : opts.token
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  }
  if (token) headers.Authorization = `Bearer ${token}`
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  let res: Response
  try {
    res = await (opts.fetchImpl ?? fetch)(`${API}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: method === 'GET' ? 'no-cache' : 'no-store',
      signal: opts.signal,
    })
  } catch {
    if (token) logActivity(method, path, 0)
    throw new GhError("Couldn't reach GitHub. Check your connection.", 0)
  }
  if (token) logActivity(method, path, res.status)
  if (res.status === 401) sessionRefused(token)
  if (res.status === 404 && opts.allow404) return null as T
  if (res.status === 204 || res.status === 205) return null as T
  const text = await res.text()
  const data = text ? (JSON.parse(text) as unknown) : null
  if (!res.ok) {
    const msg = (data as { message?: string } | null)?.message ?? `GitHub answered ${res.status}`
    throw new GhError(msg, res.status)
  }
  return data as T
}

export interface SignInOptions {
  /** keep an encrypted copy in this browser for this many days; null or 0 = this tab only */
  keepDays?: number | null
  fetchImpl?: FetchLike
  /** aborted when the visitor calls it off (Cancel, or closing the form) before it's done */
  signal?: AbortSignal
}

/** The visitor called the new token off before GitHub had answered (or before it was put in place). */
const calledOff = () => new DOMException('Called off before the new token was put in place.', 'AbortError')

/**
 * A new token was called off after its copy had been written: the copy goes
 * back to the session that stays (or away, after a Disconnect).
 */
function putBack() {
  const s = state.session
  if (s?.until != null) void keeper?.save({ token: s.token, viewer: s.viewer, until: s.until, days: s.days }).catch(() => keeper?.forget())
  else void keeper?.forget()
}

/**
 * Checks a pasted token and starts a session with it. A session already there
 * (and its kept copy) is replaced only once GitHub has accepted the new token,
 * and not at all if it's called off meanwhile: `signal` aborted, or Disconnect
 * pressed. Throws a readable error (an AbortError when called off). (A bare
 * fetch function as the second argument still works, as older tests pass it.)
 */
export async function signIn(raw: string, opts: SignInOptions | FetchLike = {}): Promise<Viewer> {
  const { keepDays = null, fetchImpl, signal } = typeof opts === 'function' ? { fetchImpl: opts } : opts
  const token = raw.trim()
  if (!/^(github_pat_|ghp_|gho_|ghu_)[A-Za-z0-9_]{20,}$/.test(token)) {
    throw new GhError('That doesn’t look like a GitHub token. Fine-grained tokens start with github_pat_.', 0)
  }
  const outs = signOuts
  const off = () => Boolean(signal?.aborted) || signOuts !== outs
  let user: Viewer
  try {
    user = await gh<Viewer>('GET', '/user', undefined, { token, fetchImpl, signal })
  } catch (e) {
    if (off()) throw calledOff()
    if (e instanceof GhError && e.status === 401) throw new GhError('GitHub didn’t accept that token — it may be expired or mistyped.', 401)
    throw e
  }
  if (off()) throw calledOff()
  const viewer: Viewer = { login: user.login, avatar_url: user.avatar_url, html_url: user.html_url }
  const days = keepDays && keepDays > 0 ? Math.min(MAX_DAYS, Math.floor(keepDays)) : null
  let until: number | null = null
  if (days) {
    const at = Date.now() + days * DAY
    const can = Boolean(keeper) && (await canKeepHere())
    if (off()) throw calledOff()
    try {
      if (!keeper || !can) throw new Error('this browser can’t keep it')
      await keeper.save({ token, viewer, until: at, days })
      until = at
    } catch {
      // a copy kept before belongs to the old token: it mustn't come back on refresh
      void keeper?.forget()
    }
    // called off while the copy was being written: the old one goes back
    if (off()) {
      putBack()
      throw calledOff()
    }
  } else {
    // this tab only: a copy kept from before mustn't come back on the next visit
    void keeper?.forget()
  }
  start({ token, viewer, until, days: until ? days : null, ...(days && !until ? { fellBack: true } : {}) })
  return viewer
}

/** Turns GitHub's terse 403/404 answers into what to change on the token page. */
export function explain(e: unknown, need: string): string {
  if (e instanceof GhError) {
    if (e.status === 403 || e.status === 404) {
      return `The token can’t ${need}. On GitHub, edit the token: give it access to this repo and the permissions Shipyard lists, then try again.`
    }
    if (e.status === 401) return 'The token expired or was revoked. Connect a new one.'
    if (e.status === 422) return `GitHub refused it: ${e.message}`
    return e.message
  }
  return (e as Error)?.message ?? String(e)
}

// ── start-up, in the browser only (the unit tests import this file in Node) ──

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  setKeeper(browserKeeper())
  void restore()
  // the site's other tabs: their Disconnect or new token applies here too
  window.addEventListener('storage', (e) => followOtherTab(e.key))
  // timers sleep with the computer and in background tabs: look again on return
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) checkTime()
  })
}
