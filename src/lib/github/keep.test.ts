import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DAY, idbKeys, keepPref, keepPrefOr, makeKeeper, NoAnswer, parseDays, PREF_KEY, RECORD_KEY, setKeepPref, Unreadable, untilText, type KeyStore, type StorageLike } from './keep.ts'
import { canKeepHere, checkTime, followOtherTab, gh, restore, sessionReady, sessionState, setKeeper, signIn, signOut, type FetchLike } from './client.ts'
import { activitySnapshot } from './activity.ts'
import { connectTokenUrl, tokenDays, tokenName } from '../setup.ts'

// Node 24 has WebCrypto; localStorage and IndexedDB are Maps here
const subtle = globalThis.crypto.subtle
const TOKEN = 'github_pat_' + 'T'.repeat(60)
const OTHER = 'github_pat_' + 'U'.repeat(60)
const VIEWER = { login: 'me', avatar_url: 'https://avatars.githubusercontent.com/u/1', html_url: 'https://github.com/me' }

function memStorage() {
  const m = new Map<string, string>()
  const storage: StorageLike = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k) }
  return { m, storage }
}
function memKeys() {
  const m = new Map<string, CryptoKey>()
  const keys: KeyStore = { get: async () => m.get('github'), put: async (k) => void m.set('github', k), delete: async () => void m.delete('github') }
  return { m, keys }
}
function fakeBrowser() {
  const s = memStorage()
  const k = memKeys()
  return { ...s, keyMap: k.m, keys: k.keys, keeper: makeKeeper(s.storage, k.keys, subtle) }
}
/** GitHub's /user: accepts the listed tokens; anything else is 401. Records what it was asked. */
function fakeGitHub(accept: Record<string, typeof VIEWER>, opts: { offline?: boolean } = {}) {
  const asked: { url: string; auth: string | null }[] = []
  const fetchImpl: FetchLike = async (url, init) => {
    const auth = new Headers(init?.headers).get('Authorization')
    asked.push({ url, auth })
    if (opts.offline) throw new TypeError('Failed to fetch')
    const token = auth?.replace(/^Bearer /, '') ?? ''
    if (!accept[token]) return new Response(JSON.stringify({ message: 'Bad credentials' }), { status: 401 })
    if (url.endsWith('/user')) return new Response(JSON.stringify({ ...accept[token], email: 'private@example.com', id: 1 }))
    return new Response('{}')
  }
  return { asked, fetchImpl }
}
const settle = () => new Promise((r) => setTimeout(r, 30))
const fresh = () => {
  signOut()
  setKeeper(null)
}

test('the keeper stores only ciphertext, under a key that can’t be exported', async () => {
  const b = fakeBrowser()
  const until = Date.now() + 15 * DAY
  await b.keeper.save({ token: TOKEN, viewer: VIEWER, until, days: 15 })
  const raw = b.m.get(RECORD_KEY)!
  assert.ok(!raw.includes(TOKEN) && !raw.includes('T'.repeat(20)), 'no plain token in storage')
  const rec = JSON.parse(raw)
  assert.deepEqual(Object.keys(rec).sort(), ['data', 'days', 'iv', 'until', 'v', 'viewer'])
  assert.equal(rec.v, 1)
  assert.equal(rec.until, until)
  assert.equal(rec.days, 15)
  assert.deepEqual(rec.viewer, VIEWER)
  assert.equal(atob(rec.iv).length, 12)

  const key = b.keyMap.get('github')!
  assert.equal(key.extractable, false)
  assert.equal((key.algorithm as AesKeyAlgorithm).name, 'AES-GCM')
  assert.equal((key.algorithm as AesKeyAlgorithm).length, 256)
  assert.deepEqual([...key.usages].sort(), ['decrypt', 'encrypt'])
  await assert.rejects(subtle.exportKey('raw', key), 'the key can’t be read out')

  assert.deepEqual(await b.keeper.load(), { token: TOKEN, viewer: VIEWER, until, days: 15 })
  assert.deepEqual(b.keeper.peek(), { viewer: VIEWER, until, days: 15 })

  // a second save keeps the key (another tab may be decrypting with it) but not the IV
  await b.keeper.save({ token: TOKEN, viewer: VIEWER, until, days: 15 })
  assert.equal(b.keyMap.get('github'), key)
  assert.notEqual(JSON.parse(b.m.get(RECORD_KEY)!).iv, rec.iv)
})

test('a changed record, or a lost key, makes the copy unreadable — never longer-lived', async () => {
  const b = fakeBrowser()
  const until = Date.now() + DAY
  await b.keeper.save({ token: TOKEN, viewer: VIEWER, until, days: 1 })
  const rec = JSON.parse(b.m.get(RECORD_KEY)!)

  b.m.set(RECORD_KEY, JSON.stringify({ ...rec, until: until + 30 * DAY }))
  await assert.rejects(b.keeper.load(), Unreadable, 'the expiry is bound to the ciphertext')

  const flipped = atob(rec.data)
  b.m.set(RECORD_KEY, JSON.stringify({ ...rec, data: btoa(String.fromCharCode(flipped.charCodeAt(0) ^ 1) + flipped.slice(1)) }))
  await assert.rejects(b.keeper.load(), Unreadable)

  b.m.set(RECORD_KEY, JSON.stringify(rec))
  b.keyMap.clear()
  await assert.rejects(b.keeper.load(), Unreadable, 'site data half-cleared: no key')

  b.m.set(RECORD_KEY, '{not json')
  assert.equal(b.keeper.peek(), 'broken')
  await assert.rejects(b.keeper.load(), Unreadable)
  b.m.delete(RECORD_KEY)
  assert.equal(b.keeper.peek(), null)
  assert.equal(await b.keeper.load(), null)
})

test('forget deletes the record and the key; the next save makes a new key', async () => {
  const b = fakeBrowser()
  await b.keeper.save({ token: TOKEN, viewer: VIEWER, until: Date.now() + DAY, days: 1 })
  const first = b.keyMap.get('github')
  const gone = b.keeper.forget()
  assert.equal(b.m.has(RECORD_KEY), false, 'the record goes at once, before anything is awaited')
  await gone
  assert.equal(b.keyMap.size, 0)
  await b.keeper.save({ token: OTHER, viewer: VIEWER, until: Date.now() + DAY, days: 1 })
  assert.ok(b.keyMap.get('github') && b.keyMap.get('github') !== first)
  assert.equal((await b.keeper.load())?.token, OTHER)
})

test('setViewer updates who it belongs to without touching the ciphertext', async () => {
  const b = fakeBrowser()
  await b.keeper.save({ token: TOKEN, viewer: VIEWER, until: Date.now() + DAY, days: 1 })
  const before = JSON.parse(b.m.get(RECORD_KEY)!)
  b.keeper.setViewer({ ...VIEWER, login: 'renamed', extra: 'x' } as typeof VIEWER)
  const after = JSON.parse(b.m.get(RECORD_KEY)!)
  assert.equal(after.data, before.data)
  assert.deepEqual(after.viewer, { ...VIEWER, login: 'renamed' }, 'only the three plain fields are kept')
  assert.equal((await b.keeper.load())?.token, TOKEN)
})

test('canKeep: false where IndexedDB or storage refuses (private windows, blocked site data)', async () => {
  const s = memStorage()
  assert.equal(await makeKeeper(s.storage, memKeys().keys, subtle).canKeep(), true)
  const refusing: KeyStore = { get: async () => Promise.reject(new Error('InvalidStateError')), put: async () => {}, delete: async () => {} }
  assert.equal(await makeKeeper(s.storage, refusing, subtle).canKeep(), false)
  const blocked: StorageLike = { getItem: () => { throw new Error('SecurityError') }, setItem: () => {}, removeItem: () => {} }
  assert.equal(await makeKeeper(blocked, memKeys().keys, subtle).canKeep(), false)
  assert.equal(makeKeeper(blocked, memKeys().keys, subtle).peek(), null, 'blocked storage reads as nothing kept, without throwing')
})

test('the choice: whole days from 1 to 90, remembered as a plain preference', () => {
  assert.equal(parseDays('30'), 30)
  assert.equal(parseDays(' 7 '), 7)
  for (const bad of ['', '0', '91', '1.5', '1e1', '-3', 'abc', '30 days']) assert.equal(parseDays(bad), null, bad)
  const s = memStorage()
  assert.equal(keepPref(s.storage), 0, 'default: this tab')
  setKeepPref(15, s.storage)
  assert.equal(s.m.get(PREF_KEY), '15')
  assert.equal(keepPref(s.storage), 15)
  setKeepPref(null, s.storage)
  assert.equal(keepPref(s.storage), 0)
  s.m.set(PREF_KEY, 'forever')
  assert.equal(keepPref(s.storage), 0)
  const blocked: StorageLike = { getItem: () => { throw new Error('SecurityError') }, setItem: () => { throw new Error('SecurityError') }, removeItem: () => {} }
  assert.equal(keepPref(blocked), 0)
  assert.doesNotThrow(() => setKeepPref(15, blocked))
})

test('a browser that has never chosen starts from the given days; a past choice wins, “this tab” too', () => {
  const s = memStorage()
  assert.equal(keepPrefOr(15, s.storage), 15, 'never chosen: the first-time default')
  setKeepPref(null, s.storage)
  assert.equal(keepPrefOr(15, s.storage), 0, 'chose this tab before: this tab')
  setKeepPref(1, s.storage)
  assert.equal(keepPrefOr(15, s.storage), 1)
  const blocked: StorageLike = { getItem: () => { throw new Error('SecurityError') }, setItem: () => {}, removeItem: () => {} }
  assert.equal(keepPrefOr(15, blocked), 15, 'storage blocked: the first-time default')
  assert.equal(keepPrefOr(15, null), 15)
})

test('the kept-until line reads like “Sat 19 Dec, 14:05”', () => {
  assert.equal(untilText(new Date(2026, 11, 19, 14, 5).getTime(), 'en-GB'), 'Sat 19 Dec, 14:05')
})

test('the token link: its expiry follows the choice (never under 7 days), a unique name, honest words', () => {
  assert.deepEqual([null, 1, 6, 7, 15, 30, 90, 400].map(tokenDays), [7, 7, 7, 7, 15, 30, 90, 366])
  const at = new Date(2026, 11, 5, 9, 7)
  const q = new URL(connectTokenUrl('me', 15, at)).searchParams
  assert.equal(q.get('expires_in'), '15')
  assert.equal(q.get('target_name'), 'me')
  assert.equal(q.get('name'), 'Shipyard 2026-12-05 09:07')
  assert.equal(tokenName(at), 'Shipyard 2026-12-05 09:07')
  assert.match(q.get('description')!, /Kept in your browser only\.$/)
  assert.doesNotMatch(q.get('description')!, /never stored/)
  assert.equal(q.get('pull_requests'), 'write')
  assert.equal(new URL(connectTokenUrl(undefined, null, at)).searchParams.get('expires_in'), '7', 'this tab: 7 days')
})

// ── the session ─────────────────────────────────────────────────────────────

test('signIn for N days keeps an encrypted copy; for this tab, it deletes any older one', async () => {
  fresh()
  const b = fakeBrowser()
  setKeeper(b.keeper)
  const g = fakeGitHub({ [TOKEN]: VIEWER, [OTHER]: VIEWER })
  const before = Date.now()
  const v = await signIn(TOKEN, { keepDays: 15, fetchImpl: g.fetchImpl })
  assert.deepEqual(v, VIEWER, 'only login, avatar and page — not the whole GitHub profile')
  const s = sessionState().session!
  assert.equal(s.token, TOKEN)
  assert.equal(s.days, 15)
  assert.ok(s.until! >= before + 15 * DAY && s.until! <= Date.now() + 15 * DAY)
  assert.equal((await b.keeper.load())?.token, TOKEN)
  assert.ok(![...b.m.values()].some((v) => v.includes(TOKEN)))

  await signIn(OTHER, { keepDays: null, fetchImpl: g.fetchImpl })
  assert.equal(sessionState().session?.until, null)
  assert.equal(sessionState().session?.token, OTHER)
  await settle()
  assert.equal(b.m.has(RECORD_KEY), false, 'this tab only: nothing kept to come back on refresh')
  assert.equal(b.keyMap.size, 0)
  fresh()
})

test('a store that fails falls back to this tab, with a note — never a crash', async () => {
  fresh()
  const s = memStorage()
  const k = memKeys()
  const b = makeKeeper(s.storage, k.keys, subtle)
  await b.save({ token: OTHER, viewer: VIEWER, until: Date.now() + DAY, days: 1 })
  setKeeper(makeKeeper({ ...s.storage, setItem: () => { throw new Error('QuotaExceededError') } }, k.keys, subtle))
  const g = fakeGitHub({ [TOKEN]: VIEWER })
  await signIn(TOKEN, { keepDays: 15, fetchImpl: g.fetchImpl })
  const st = sessionState().session!
  assert.equal(st.token, TOKEN)
  assert.equal(st.until, null)
  assert.equal(st.days, null)
  assert.equal(st.fellBack, true)
  await settle()
  assert.equal(s.m.has(RECORD_KEY), false, 'the older copy (another token) doesn’t come back either')

  setKeeper(null) // no IndexedDB or WebCrypto at all
  await signIn(TOKEN, { keepDays: 1, fetchImpl: g.fetchImpl })
  assert.equal(sessionState().session?.fellBack, true)
  fresh()
})

test('start-up: a kept copy is restored at once with its stored name, then checked with GitHub', async () => {
  fresh()
  const b = fakeBrowser()
  const until = Date.now() + 15 * DAY
  await b.keeper.save({ token: TOKEN, viewer: VIEWER, until, days: 15 })
  setKeeper(b.keeper)
  const g = fakeGitHub({ [TOKEN]: { ...VIEWER, avatar_url: 'https://avatars.githubusercontent.com/u/1?v=5' } })
  const done = restore({ fetchImpl: g.fetchImpl })
  assert.equal(sessionState().restoring, true)
  await done
  const s = sessionState().session!
  assert.deepEqual([s.token, s.viewer.login, s.until, s.days, sessionState().restoring], [TOKEN, 'me', until, 15, false])
  await settle()
  assert.equal(g.asked.length, 1)
  assert.match(g.asked[0].url, /\/user$/)
  assert.equal(sessionState().session?.viewer.avatar_url, 'https://avatars.githubusercontent.com/u/1?v=5', 'GitHub’s fresher answer is shown…')
  assert.equal(b.keeper.peek() !== 'broken' && b.keeper.peek()?.viewer.avatar_url, 'https://avatars.githubusercontent.com/u/1?v=5', '…and kept')
  assert.ok(activitySnapshot().some((e) => e.path === '/user'), 'the check is in the activity log, like every call with the token')
  assert.ok(!activitySnapshot().some((e) => e.path.includes(TOKEN)))
  fresh()
})

test('start-up: GitHub refuses the kept token → forgotten, notice “expired”; offline → kept', async () => {
  fresh()
  let b = fakeBrowser()
  await b.keeper.save({ token: TOKEN, viewer: VIEWER, until: Date.now() + DAY, days: 1 })
  setKeeper(b.keeper)
  await restore({ fetchImpl: fakeGitHub({}).fetchImpl })
  await settle()
  assert.equal(sessionState().session, null)
  assert.equal(sessionState().notice?.why, 'expired')
  assert.equal(b.m.has(RECORD_KEY), false)
  assert.equal(b.keyMap.size, 0)

  b = fakeBrowser()
  await b.keeper.save({ token: TOKEN, viewer: VIEWER, until: Date.now() + DAY, days: 1 })
  setKeeper(b.keeper)
  await restore({ fetchImpl: fakeGitHub({}, { offline: true }).fetchImpl })
  await settle()
  assert.equal(sessionState().session?.token, TOKEN, 'no answer is not a refusal')
  assert.ok(b.m.has(RECORD_KEY))
  fresh()
})

test('start-up: past its time → deleted, notice “ended” with the days; unreadable → deleted, notice “unreadable”', async () => {
  fresh()
  let b = fakeBrowser()
  await b.keeper.save({ token: TOKEN, viewer: VIEWER, until: Date.now() - 1000, days: 15 })
  setKeeper(b.keeper)
  await restore({ fetchImpl: fakeGitHub({ [TOKEN]: VIEWER }).fetchImpl })
  await settle()
  assert.equal(sessionState().session, null)
  assert.deepEqual([sessionState().notice?.why, sessionState().notice?.days], ['ended', 15])
  assert.equal(b.m.has(RECORD_KEY), false)
  assert.equal(b.keyMap.size, 0)

  b = fakeBrowser()
  await b.keeper.save({ token: TOKEN, viewer: VIEWER, until: Date.now() + DAY, days: 1 })
  b.keyMap.clear()
  setKeeper(b.keeper)
  await restore({ fetchImpl: fakeGitHub({ [TOKEN]: VIEWER }).fetchImpl })
  await settle()
  assert.equal(sessionState().session, null)
  assert.equal(sessionState().notice?.why, 'unreadable')
  assert.equal(b.m.has(RECORD_KEY), false)
  fresh()
})

test('a call made right after load waits for the restore, and goes out with the restored token', async () => {
  fresh()
  const b = fakeBrowser()
  await b.keeper.save({ token: TOKEN, viewer: VIEWER, until: Date.now() + DAY, days: 1 })
  setKeeper(b.keeper)
  const g = fakeGitHub({ [TOKEN]: VIEWER })
  void restore({ verify: false })
  // the restore is still decrypting when this call is made
  await gh('GET', '/repos/me/private', undefined, { fetchImpl: g.fetchImpl })
  assert.equal(g.asked[0].auth, `Bearer ${TOKEN}`)
  await sessionReady()
  fresh()
})

test('any 401 to the session’s token ends it (copy deleted, notice “expired”); a 401 to another token doesn’t', async () => {
  fresh()
  const b = fakeBrowser()
  setKeeper(b.keeper)
  const g = fakeGitHub({ [TOKEN]: VIEWER })
  await signIn(TOKEN, { keepDays: 15, fetchImpl: g.fetchImpl })

  // checking a new token that GitHub refuses: the current session stays
  await assert.rejects(signIn(OTHER, { keepDays: 15, fetchImpl: g.fetchImpl }), /didn’t accept that token/)
  assert.equal(sessionState().session?.token, TOKEN)
  assert.equal((await b.keeper.load())?.token, TOKEN, 'and so does its kept copy')

  // the session's own token refused (revoked on GitHub, say)
  const revoked: FetchLike = async () => new Response('{"message":"Bad credentials"}', { status: 401 })
  await assert.rejects(gh('GET', '/repos/me/site', undefined, { fetchImpl: revoked }))
  assert.equal(sessionState().session, null)
  assert.equal(sessionState().notice?.why, 'expired')
  await settle()
  assert.equal(b.m.has(RECORD_KEY), false)
  fresh()
})

test('replacing: the new token takes over (and its kept copy) only once GitHub accepts it', async () => {
  fresh()
  const b = fakeBrowser()
  setKeeper(b.keeper)
  const g = fakeGitHub({ [TOKEN]: VIEWER, [OTHER]: { ...VIEWER, login: 'other' } })
  await signIn(TOKEN, { keepDays: 1, fetchImpl: g.fetchImpl })
  const firstUntil = sessionState().session!.until!
  await signIn(OTHER, { keepDays: 30, fetchImpl: g.fetchImpl })
  const s = sessionState().session!
  assert.deepEqual([s.token, s.viewer.login, s.days], [OTHER, 'other', 30])
  assert.ok(s.until! > firstUntil + 28 * DAY)
  const kept = await b.keeper.load()
  assert.deepEqual([kept?.token, kept?.days], [OTHER, 30])
  fresh()
})

test('Disconnect: session gone, kept copy and key deleted, activity cleared, notice “signedOut”', async () => {
  fresh()
  const b = fakeBrowser()
  setKeeper(b.keeper)
  await signIn(TOKEN, { keepDays: 15, fetchImpl: fakeGitHub({ [TOKEN]: VIEWER }).fetchImpl })
  assert.ok(activitySnapshot().length > 0)
  signOut()
  assert.equal(sessionState().session, null)
  assert.equal(sessionState().notice?.why, 'signedOut')
  assert.equal(b.m.has(RECORD_KEY), false, 'deleted at once')
  await settle()
  assert.equal(b.keyMap.size, 0)
  assert.equal(activitySnapshot().length, 0)
  fresh()
})

test('the chosen time runs out in an open tab — even past setTimeout’s 24.8-day limit', async (t) => {
  fresh()
  const b = fakeBrowser()
  setKeeper(b.keeper)
  // the real setTimeout: no wait it's asked for may pass the limit (a longer one would fire at once)
  const delays: number[] = []
  const real = globalThis.setTimeout
  t.mock.method(globalThis, 'setTimeout', ((fn: () => void, ms?: number) => (delays.push(ms ?? 0), real(fn, ms))) as typeof setTimeout)
  await signIn(TOKEN, { keepDays: 90, fetchImpl: fakeGitHub({ [TOKEN]: VIEWER }).fetchImpl })
  assert.ok(delays.length > 0 && delays.every((d) => d <= 2 ** 31 - 1), `waits asked for: ${delays.join(', ')}`)
  t.mock.restoreAll()

  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.UTC(2026, 11, 5, 12) })
  await signIn(TOKEN, { keepDays: 30, fetchImpl: fakeGitHub({ [TOKEN]: VIEWER }).fetchImpl })
  const until = sessionState().session!.until!
  assert.equal(until, Date.UTC(2026, 11, 5, 12) + 30 * DAY)
  t.mock.timers.tick(2 ** 31 - 1)
  assert.equal(sessionState().session?.token, TOKEN, 'still connected after 24.8 days (no early fire)')
  t.mock.timers.tick(until - Date.now() - 1)
  assert.equal(sessionState().session?.token, TOKEN, 'a millisecond before the end')
  t.mock.timers.tick(1)
  assert.equal(sessionState().session, null)
  assert.deepEqual([sessionState().notice?.why, sessionState().notice?.days], ['ended', 30])
  assert.equal(b.m.has(RECORD_KEY), false)
  t.mock.timers.reset()

  // a tab that slept through the end: checked again when it's shown
  await signIn(TOKEN, { keepDays: 1, fetchImpl: fakeGitHub({ [TOKEN]: VIEWER }).fetchImpl })
  checkTime(sessionState().session!.until! + 1)
  assert.equal(sessionState().notice?.why, 'ended')
  fresh()
})

test('other tabs: Disconnect there drops a session from the copy here; a this-tab session stays; a new copy is picked up', async () => {
  fresh()
  const b = fakeBrowser()
  setKeeper(b.keeper)
  const g = fakeGitHub({ [TOKEN]: VIEWER, [OTHER]: { ...VIEWER, login: 'other' } })
  await signIn(TOKEN, { keepDays: 15, fetchImpl: g.fetchImpl })

  // the other tab connected another token for 30 days
  const other = makeKeeper(b.storage, b.keys, subtle)
  await other.save({ token: OTHER, viewer: { ...VIEWER, login: 'other' }, until: Date.now() + 30 * DAY, days: 30 })
  followOtherTab(RECORD_KEY)
  await sessionReady()
  assert.deepEqual([sessionState().session?.token, sessionState().session?.viewer.login, sessionState().session?.days], [OTHER, 'other', 30])

  // the other tab disconnected
  await other.forget()
  followOtherTab(RECORD_KEY)
  assert.equal(sessionState().session, null)
  assert.notEqual(sessionState().notice?.why, 'expired', 'no “expired” notice for a Disconnect elsewhere')

  // a session connected for this tab only doesn't depend on the copy
  await signIn(TOKEN, { keepDays: null, fetchImpl: g.fetchImpl })
  await settle()
  b.storage.setItem(RECORD_KEY, 'garbage from somewhere')
  followOtherTab(RECORD_KEY)
  await settle()
  assert.equal(sessionState().session?.token, TOKEN)
  followOtherTab(null) // localStorage.clear() elsewhere
  assert.equal(sessionState().session?.token, TOKEN)
  fresh()
})

// ── a new token called off while it's checked ───────────────────────────────

/** GitHub's /user, answering only when `answer()` is called (a slow network). Like fetch, it gives up when aborted — unless told to answer anyway. */
function slowGitHub(accept: Record<string, typeof VIEWER>, opts: { answersAnyway?: boolean } = {}) {
  let answer!: () => void
  const gate = new Promise<void>((r) => (answer = r))
  const fetchImpl: FetchLike = async (_url, init) => {
    const token = new Headers(init?.headers).get('Authorization')?.replace(/^Bearer /, '') ?? ''
    await new Promise<void>((resolve, reject) => {
      void gate.then(resolve)
      if (!opts.answersAnyway) init?.signal?.addEventListener('abort', () => reject(new DOMException('The operation was aborted.', 'AbortError')))
    })
    return accept[token] ? new Response(JSON.stringify(accept[token])) : new Response('{"message":"Bad credentials"}', { status: 401 })
  }
  return { fetchImpl, answer: () => answer() }
}

test('a new token called off before GitHub answers (Cancel, Close, Escape) changes nothing: the session and its kept copy stay', async () => {
  fresh()
  const b = fakeBrowser()
  setKeeper(b.keeper)
  await signIn(TOKEN, { keepDays: 1, fetchImpl: fakeGitHub({ [TOKEN]: VIEWER }).fetchImpl })
  const before = b.m.get(RECORD_KEY)
  for (const [answersAnyway, keepDays] of [[false, 15], [true, 15], [true, null]] as const) {
    const g = slowGitHub({ [OTHER]: { ...VIEWER, login: 'other' } }, { answersAnyway })
    const ctl = new AbortController()
    const replacing = signIn(OTHER, { keepDays, fetchImpl: g.fetchImpl, signal: ctl.signal })
    ctl.abort()
    g.answer()
    await assert.rejects(replacing, { name: 'AbortError' })
    await settle()
    const s = sessionState().session
    assert.deepEqual([s?.token, s?.days], [TOKEN, 1], `still the old session (GitHub ${answersAnyway ? 'answered anyway' : 'was never heard'}, ${keepDays ?? 'this tab'})`)
    assert.equal(b.m.get(RECORD_KEY), before, 'and its kept copy, untouched')
  }
  fresh()
})

test('Disconnect while a new token is checked: it doesn’t connect afterwards, and nothing is kept', async () => {
  fresh()
  const b = fakeBrowser()
  setKeeper(b.keeper)
  await signIn(TOKEN, { keepDays: 1, fetchImpl: fakeGitHub({ [TOKEN]: VIEWER }).fetchImpl })
  const g = slowGitHub({ [OTHER]: { ...VIEWER, login: 'other' } })
  // no signal: Disconnect is pressed somewhere else (the nav menu), not in the form
  const replacing = signIn(OTHER, { keepDays: 15, fetchImpl: g.fetchImpl })
  signOut()
  g.answer()
  await assert.rejects(replacing, { name: 'AbortError' })
  await settle()
  assert.equal(sessionState().session, null)
  assert.equal(sessionState().notice?.why, 'signedOut')
  assert.equal(b.m.has(RECORD_KEY), false)
  assert.equal(b.keyMap.size, 0)
  fresh()
})

test('called off while the new copy is being written: the old copy goes back (none after a Disconnect)', async () => {
  for (const how of ['cancel', 'disconnect'] as const) {
    fresh()
    const s = memStorage()
    const k = memKeys()
    // a key store that waits (when told to) while a copy is being written
    let hold: Promise<void> | null = null
    let inSave = () => {}
    const slowKeys: KeyStore = {
      ...k.keys,
      async get() {
        if (hold) {
          inSave()
          await hold
        }
        return k.keys.get()
      },
    }
    const keeper = makeKeeper(s.storage, slowKeys, subtle)
    setKeeper(keeper)
    const g = fakeGitHub({ [TOKEN]: VIEWER, [OTHER]: { ...VIEWER, login: 'other' } })
    await signIn(TOKEN, { keepDays: 1, fetchImpl: g.fetchImpl })
    const before = await keeper.load()

    let release = () => {}
    hold = new Promise((r) => (release = r))
    const saving = new Promise<void>((r) => (inSave = r))
    const ctl = new AbortController()
    const replacing = signIn(OTHER, { keepDays: 15, fetchImpl: g.fetchImpl, signal: ctl.signal })
    await saving
    if (how === 'cancel') ctl.abort()
    else signOut()
    hold = null
    release()
    await assert.rejects(replacing, { name: 'AbortError' })
    await settle()
    if (how === 'cancel') {
      assert.equal(sessionState().session?.token, TOKEN)
      assert.deepEqual(await keeper.load(), before, 'cancelled: the old token’s copy is back, same days and end')
    } else {
      assert.equal(sessionState().session, null)
      assert.equal(s.m.has(RECORD_KEY), false, 'disconnected: nothing kept')
      assert.equal(k.m.size, 0)
    }
  }
  fresh()
})

test('IndexedDB that never answers holds nothing up: days fall back to this tab; a kept copy is left for the next visit', async () => {
  // open() returns a request that never fires success, error or blocked (an old Safari's could hang)
  const silent = { open: () => ({}) } as unknown as IDBFactory
  await assert.rejects(idbKeys(silent, 20).get(), NoAnswer)
  assert.equal(await makeKeeper(memStorage().storage, idbKeys(silent, 20), subtle).canKeep(), false)

  // a connection that opens after the wait is closed again
  let req: { result?: { close(): void }; onsuccess?: () => void } = {}
  let closed = false
  await assert.rejects(idbKeys({ open: () => (req = {}) } as unknown as IDBFactory, 20).get(), NoAnswer)
  req.result = { close: () => void (closed = true) }
  req.onsuccess?.()
  assert.equal(closed, true)

  // connecting for 15 days: connected for this tab, with the note
  fresh()
  setKeeper(makeKeeper(memStorage().storage, idbKeys(silent, 20), subtle))
  await signIn(TOKEN, { keepDays: 15, fetchImpl: fakeGitHub({ [TOKEN]: VIEWER }).fetchImpl })
  assert.deepEqual([sessionState().session?.token, sessionState().session?.until, sessionState().session?.fellBack], [TOKEN, null, true])

  // a copy kept on an earlier visit: the restore gives up, says why, and leaves the copy
  fresh()
  const b = fakeBrowser()
  await b.keeper.save({ token: TOKEN, viewer: VIEWER, until: Date.now() + DAY, days: 1 })
  const rec = b.m.get(RECORD_KEY)
  setKeeper(makeKeeper(b.storage, idbKeys(silent, 20), subtle))
  const g = fakeGitHub({})
  void restore({ fetchImpl: g.fetchImpl })
  assert.equal(sessionState().restoring, true)
  // a call made meanwhile (checking a public repo) goes ahead, without a token
  await gh('GET', '/repos/octo/public', undefined, { fetchImpl: g.fetchImpl }).catch(() => {})
  assert.deepEqual(g.asked.map((x) => x.auth), [null])
  await sessionReady()
  assert.deepEqual([sessionState().session, sessionState().restoring, sessionState().notice?.why], [null, false, 'noAnswer'])
  assert.equal(b.m.get(RECORD_KEY), rec, 'the kept copy stays for the next visit')
  const t0 = Date.now()
  assert.equal(await canKeepHere(), false, 'nothing can be kept on this visit either…')
  assert.ok(Date.now() - t0 < 15, '…and the form knows at once, without asking the same storage again')
  fresh()
})

test('the token never lands in storage, notices, errors or the activity log', async () => {
  fresh()
  const b = fakeBrowser()
  setKeeper(b.keeper)
  const g = fakeGitHub({ [TOKEN]: VIEWER })
  await signIn(TOKEN, { keepDays: 15, fetchImpl: g.fetchImpl })
  const err = await signIn(OTHER, { fetchImpl: g.fetchImpl }).catch((e) => e as Error)
  assert.ok(!err.message.includes(OTHER))
  await gh('GET', '/repos/me/site', undefined, { fetchImpl: async () => new Response('{}', { status: 401 }) }).catch(() => {})
  const seen = JSON.stringify([[...b.m.entries()], sessionState().notice, activitySnapshot()])
  assert.ok(!seen.includes(TOKEN) && !seen.includes(OTHER))
  fresh()
})
