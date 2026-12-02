// Makes a moderator code for the chat, on your own machine.
//
//   node scripts/moderator-code.mjs
//
// Prints two lines. The code is secret: keep it in a password manager and sign
// in with it at #/moderate. The public key goes into store.config.json under
// "admins" (one per moderator); it works after the next deploy.
import { webcrypto } from 'node:crypto'

const c = globalThis.crypto ?? webcrypto
const pair = await c.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
const { x, y, d } = await c.subtle.exportKey('jwk', pair.privateKey)
const pub = Buffer.from(await c.subtle.exportKey('raw', pair.publicKey)).toString('base64url')
console.log(`Moderator code (secret):     id1_${x}${y}${d}`)
console.log(`Public key (store.config.json "admins"): ${pub}`)
