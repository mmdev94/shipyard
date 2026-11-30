// Shipyard Store — the rules shared by the server (server.mjs) and the browser
// (client.mjs). No dependencies. An app on ms.computer runs as three replicas
// that share nothing, can't call out and have no database, so the data is a
// set of signed entries that merge the same way wherever they meet:
//
//   entry = { c, k, v, t, by, sig, o?, m? }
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
export const LIMITS = { valueBytes: 16 * 1024, depth: 64, ahead: 60_000, pushBytes: 512 * 1024 }

const te = new TextEncoder()

export const NAME = /^[a-z0-9][a-z0-9-]{0,31}$/
export const REPLICA = /^[0-9a-f]{12}$/
const KEY = /^[\w.:@-]{1,128}$/
const B64 = /^[A-Za-z0-9_-]+$/

/** What a signature covers: a fixed array, so it never depends on key order. */
export function signedBytes(app, e) {
  return te.encode(JSON.stringify(['shipyard-store', VERSION, app, e.c, e.k, e.v ?? null, e.t, e.by, e.o ?? null, e.m === true]))
}

export const b64u = {
  enc: (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
  dec: (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)),
}
/** One spelling per value: the decoder would accept others, and each would look like another entry. */
const canonical = (s, bytes) => {
  if (!B64.test(s)) return false
  try {
    const raw = b64u.dec(s)
    return raw.length === bytes && b64u.enc(raw) === s
  } catch {
    return false
  }
}

// ECDSA signatures come in pairs, (r, s) and (r, n−s), both valid. Only the one
// with the small s counts, so nobody can turn a signature into a second one.
const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n
const sOf = (raw) => raw.slice(32).reduce((n, b) => (n << 8n) | BigInt(b), 0n)
export function lowS(sig) {
  const raw = new Uint8Array(sig)
  const s = sOf(raw)
  if (s <= N / 2n) return raw
  let x = N - s
  for (let i = 63; i >= 32; i--) {
    raw[i] = Number(x & 255n)
    x >>= 8n
  }
  return raw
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

/** Nesting deeper than JSON.stringify can stand would break every reader; checked without recursion. */
function tooDeep(v) {
  const stack = [[v, 1]]
  while (stack.length) {
    const [x, d] = stack.pop()
    if (x === null || typeof x !== 'object') continue
    if (d > LIMITS.depth) return true
    for (const k of Object.keys(x)) stack.push([x[k], d + 1])
  }
  return false
}

/** Checks the shape of an entry; returns why it's refused, or null. `now` guards against entries dated far ahead. */
export function badShape(e, now) {
  if (!e || typeof e !== 'object') return 'not an entry'
  if (typeof e.c !== 'string' || !NAME.test(e.c)) return 'bad collection name'
  if (typeof e.k !== 'string' || !KEY.test(e.k)) return 'bad key'
  if (!Number.isSafeInteger(e.t) || e.t < 0) return 'bad time'
  if (e.t > now + LIMITS.ahead) return 'dated in the future'
  if (typeof e.by !== 'string' || !canonical(e.by, 65)) return 'bad author key'
  if (typeof e.sig !== 'string' || !canonical(e.sig, 64)) return 'bad signature'
  if (sOf(b64u.dec(e.sig)) > N / 2n) return 'bad signature'
  if (e.o !== undefined && (typeof e.o !== 'string' || !canonical(e.o, 65))) return 'bad owner'
  if (e.m !== undefined && e.m !== true) return 'bad moderation flag'
  if (tooDeep(e.v)) return `value nested over ${LIMITS.depth} levels`
  let size
  try {
    size = te.encode(JSON.stringify(e.v ?? null)).length
  } catch {
    return 'value isn’t JSON'
  }
  if (size > LIMITS.valueBytes) return `value over ${LIMITS.valueBytes} bytes`
  return null
}

/** Only the known, signed fields, so nothing rides along. */
export const clean = (e) => ({ c: e.c, k: e.k, v: e.v ?? null, t: e.t, by: e.by, sig: e.sig, ...(e.o !== undefined && { o: e.o }), ...(e.m && { m: true }) })

export async function verify(app, e) {
  // Without WebCrypto this must fail loudly, not call every signature false.
  const { subtle } = globalThis.crypto ?? {}
  if (!subtle) throw new Error('Shipyard Store needs WebCrypto (a page served over https, or Node 18+)')
  try {
    const key = await subtle.importKey('raw', b64u.dec(e.by), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
    return await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, b64u.dec(e.sig), signedBytes(app, e))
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
  if (e.m) return admins.includes(e.by) && (e.v ?? null) === null && typeof e.o === 'string'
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
const hex8 = (n) => n.toString(16).padStart(8, '0')
export const BUCKETS = 64
export const bucketOf = (id) => fnv(id, 0) % BUCKETS
/** Which of n equal parts an entry is exported in. */
export const partOf = (key, n) => fnv(key, 7) % n
/** A fingerprint of one version of an entry. */
export const printOf = (id, e) => [fnv(`${id}|${e.t}|${e.sig}`, 1), fnv(`${e.sig}|${e.t}|${id}`, 2)]
export const markOf = (id, e) => printOf(id, e).map(hex8).join('')

/** 64 XOR fingerprints, one per bucket, for a map id → entry: equal sets give equal numbers. */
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
export const hexDigest = (d) => d.map(([x, y]) => hex8(x) + hex8(y))
