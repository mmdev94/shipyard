// Shipyard Store — the rules shared by the server (server.mjs) and the browser
// (client.mjs). No dependencies. An app on ms.computer runs as three replicas
// that share nothing, can't call out and have no database, so the data is a
// set of signed entries that merge the same way wherever they meet:
//
//   entry = { c, k, v, t, by, sig, m? }
//     c    collection ("comments")
//     k    the author's own key inside the collection ("hello"), or the shared key
//     v    any JSON value; null deletes
//     t    when it was written (ms); the newest write of a key wins
//     by   the author's device key (raw P-256 public key, base64url)
//     sig  ECDSA P-256 signature over everything above plus the app name
//     o    only in moderation: whose entry this removes; m: true marks it
//
// Two entries for the same key merge to the larger of (m, t, sig) — the same
// answer in any order, so replicas and browsers always converge.

export const VERSION = 1
export const LIMITS = { name: 32, key: 128, valueBytes: 16 * 1024, ahead: 60_000, pushBytes: 512 * 1024 }

const te = new TextEncoder()

export const NAME = /^[a-z0-9][a-z0-9-]{0,31}$/
const KEY = /^[\w.:@-]{1,128}$/

/** What a signature covers: a fixed array, so it never depends on key order. */
export function signedBytes(app, e) {
  return te.encode(JSON.stringify(['shipyard-store', VERSION, app, e.c, e.k, e.v ?? null, e.t, e.by, e.o ?? null, e.m === true]))
}

export const b64u = {
  enc: (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
  dec: (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)),
}

/** The entry's identity: one per key and author in "own" collections, one per key in "shared" ones. */
export const idOf = (mode, e) => (mode === 'own' ? `${e.o ?? e.by}/${e.k}` : e.k)

/** Which of two entries for the same id wins. Total order: moderation, then time, then the signature. */
export function wins(a, b) {
  const ma = a.m === true ? 1 : 0
  const mb = b.m === true ? 1 : 0
  if (ma !== mb) return ma > mb
  if (a.t !== b.t) return a.t > b.t
  return a.sig > b.sig
}

/** Checks the shape of an entry; returns why it's refused, or null. `now` guards against entries dated far ahead. */
export function badShape(e, now) {
  if (!e || typeof e !== 'object') return 'not an entry'
  if (typeof e.c !== 'string' || !NAME.test(e.c)) return 'bad collection name'
  if (typeof e.k !== 'string' || !KEY.test(e.k)) return 'bad key'
  if (!Number.isSafeInteger(e.t) || e.t < 0) return 'bad time'
  if (e.t > now + LIMITS.ahead) return 'dated in the future'
  if (typeof e.by !== 'string' || e.by.length < 80 || e.by.length > 120) return 'bad author key'
  if (typeof e.sig !== 'string' || e.sig.length < 80 || e.sig.length > 100) return 'bad signature'
  if (e.o !== undefined && (typeof e.o !== 'string' || e.o.length > 120)) return 'bad owner'
  if (e.m !== undefined && e.m !== true) return 'bad moderation flag'
  let size = 0
  try {
    size = te.encode(JSON.stringify(e.v ?? null)).length
  } catch {
    return 'value isn’t JSON'
  }
  if (size > LIMITS.valueBytes) return `value over ${LIMITS.valueBytes} bytes`
  return null
}

export async function verify(app, e) {
  try {
    const key = await crypto.subtle.importKey('raw', b64u.dec(e.by), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
    return await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, b64u.dec(e.sig), signedBytes(app, e))
  } catch {
    return false
  }
}

/**
 * Whether an author may write this entry: their own keys in an "own"
 * collection, any key in a "shared" one — except removing someone else's,
 * which takes an admin key (a moderation entry always deletes).
 */
export function mayWrite(mode, e, admins) {
  if (e.m) return admins.includes(e.by) && e.v === null && typeof e.o === 'string'
  if (e.o !== undefined) return false
  return mode === 'own' || mode === 'shared'
}

// ── digests: cheap "do we hold the same entries?" ────────────────────────────

function fnv(s, seed) {
  let h = 0x811c9dc5 ^ seed
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}
export const BUCKETS = 64
export const bucketOf = (id) => fnv(id, 0) % BUCKETS
/** An order-independent fingerprint of entries: equal sets give equal numbers. */
export const printOf = (id, e) => [fnv(`${id}|${e.t}|${e.sig}`, 1), fnv(`${id}|${e.t}|${e.sig}`, 2)]

/** 64 XOR fingerprints, one per bucket, for a map id → entry. */
export function digest(map) {
  const d = newDigest()
  for (const [id, e] of map) toggle(d, id, e)
  return hexDigest(d)
}
export const newDigest = () => Array.from({ length: BUCKETS }, () => [0, 0])
/** Adds an entry to a digest, or takes it out again (XOR does both). */
export function toggle(d, id, e) {
  const b = d[bucketOf(id)]
  const [x, y] = printOf(id, e)
  b[0] = (b[0] ^ x) >>> 0
  b[1] = (b[1] ^ y) >>> 0
}
export const hexDigest = (d) => d.map(([x, y]) => x.toString(16).padStart(8, '0') + y.toString(16).padStart(8, '0'))
