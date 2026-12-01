import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hereFrom, idOfPerson, isRef, label, mentions, messageFrom, nameProblem, nameTaken, newId, onlyEmoji, parts, peopleFrom, personOf, reactionsFrom, refOf, roomsFrom, siteFrom, siteTitle, summary, tidy, toggled, type Row } from './talk.ts'

const key = async () => {
  const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])
  return btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.exportKey('raw', k.publicKey)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
const [A, B, C] = await Promise.all([key(), key(), key()])
const row = (by: string, k: string, value: unknown, at = 1000, mine = false): Row => ({ key: k, value, at, by, mine, id: `${by}/${k}` })
const S = 'taodrop-x2274'

test('sites: whatever is pasted, only real ms.computer names', () => {
  for (const t of ['taodrop-x2274', 'https://taodrop-x2274.ms.computer', 'http://TaoDrop-x2274.ms.computer/a?b#c', ' taodrop-x2274.ms.computer/ ']) assert.equal(siteFrom(t), S)
  for (const t of ['', 'taodrop', 'https://taodrop-x2274.ms.computer.evil.com', 'https://evil.com/taodrop-x2274', 'a b', '-x2274', 'javascript:alert(1)', 'https://u@taodrop-x2274.ms.computer', `${'a'.repeat(60)}-x2274`]) assert.equal(siteFrom(t), null, t)
  assert.equal(siteTitle('letter-to-the-future-y2765'), 'Letter To The Future')
})

test('names: what can be picked, and who has it', () => {
  for (const n of ['anna', 'Anna_2', 'Мария', '日本', 'a-b', 'ab']) assert.equal(nameProblem(n), null, n)
  for (const n of ['a', '', ' ', 'x'.repeat(21), 'a b', '-ab', 'ab-', '<b>', 'ad​min', 'Admin', 'ＳＨＩＰＹＡＲＤ', '@anna', 'a\nb']) assert.ok(nameProblem(n), JSON.stringify(n))
  const p = peopleFrom([row(A, 'me', { n: 'Anna', a: '🦊' }), row(B, 'me', { n: '<img>', a: 'x' }), row(C, 'other', { n: 'Zed' }), row(C, 'me', 'Zed')])
  assert.equal(label(p.get(A)!), 'Anna')
  assert.equal(p.get(B)!.name, null)
  assert.match(label(p.get(B)!), /^guest-[0-9a-z]{5}$/)
  assert.ok(!p.has(C))
  assert.match(label(personOf(p, C)), /^guest-/)
  assert.ok(nameTaken(p, ' ANNA ', B))
  assert.ok(!nameTaken(p, 'anna', A))
  assert.ok(!nameTaken(p, 'bob', B))
})

test('an ID comes from the key: the same every time, different for everyone, never thrown off', () => {
  assert.match(idOfPerson(A), /^[0-9a-z]{12}$/)
  assert.equal(idOfPerson(A), idOfPerson(A))
  assert.notEqual(idOfPerson(A), idOfPerson(B))
  assert.equal(idOfPerson('!!'), '0'.repeat(12))
  assert.ok(isRef(refOf(newId(), A)))
})

test('messages: sorted, replies and edits kept, anything malformed left out', () => {
  const t = 1_796_000_000_000
  const id = newId(t)
  const ref = refOf(id, A)
  const rooms = roomsFrom([
    row(B, `${S}:${newId(t + 5)}`, { x: 'second', r: ref }, t + 6),
    row(A, `${S}:${id}`, { x: 'first', e: 1 }, t + 90_000, true),
    row(A, `one-line-b7794:${newId(t)}`, { x: 'elsewhere' }, t),
    row(C, `${S}:nope`, { x: 'bad id' }),
    row(C, `nosite:${newId(t)}`, { x: 'bad site' }),
    row(C, `${S}:${newId(t)}`, { x: 5 }),
    row(C, `${S}:${newId(t)}`, { x: ' ​ ' }),
    row(C, `${S}:${newId(t)}`, { x: 'y'.repeat(4001) }),
    row(C, `${S}:${newId(t)}`, 'text'),
    row(C, `${S}:${newId(t)}`, null),
    row(C, `${S}:${newId(t + 7)}`, { x: 'odd reply', r: '<script>' }, t + 8),
  ])
  assert.deepEqual(rooms.get(S)!.map((m) => m.text), ['first', 'second', 'odd reply'])
  const [first, second, third] = rooms.get(S)!
  assert.ok(first.edited && first.mine && first.at === t && first.signed === t + 90_000)
  assert.equal(second.reply, first.ref)
  assert.equal(third.reply, null)
  // the key can't date a message after its own signature
  assert.equal(messageFrom(row(A, `${S}:${newId(t + 1e9)}`, { x: 'early' }, t))!.at, t)
  assert.deepEqual({ ...summary(rooms.get(S)), last: summary(rooms.get(S)).last!.text }, { messages: 3, people: 3, last: 'odd reply' })
  assert.equal(summary(rooms.get(S), new Set([C])).last!.text, 'second')
  assert.deepEqual(summary(undefined), { messages: 0, people: 0, last: null })
})

test('text: hidden and reversing characters go, and so do towers of marks', () => {
  assert.equal(tidy('a‮b​\u0000c\r\nd   \n\n\n\ne'), 'abc\nd\n\ne')
  assert.equal([...tidy('e' + '́'.repeat(50))].length, 5)
})

test('text: links, code and names; never HTML, never a script', () => {
  assert.deepEqual(parts('hi @anna, see https://x.ms.computer/a(b). `a @b` <b>'), [
    { t: 'text', s: 'hi ' },
    { t: 'at', s: '@anna', name: 'anna' },
    { t: 'text', s: ', see ' },
    { t: 'link', s: 'https://x.ms.computer/a(b', href: 'https://x.ms.computer/a(b' },
    { t: 'text', s: '). ' },
    { t: 'code', s: 'a @b' },
    { t: 'text', s: ' <b>' },
  ])
  for (const s of ['javascript:alert(1)', 'data:text/html,x', 'https://user:pw@evil.com', 'me@anna.com', 'https://']) assert.ok(parts(s).every((p) => p.t === 'text'), s)
  assert.equal(parts('a https://user@evil.com b').map((p) => p.s).join(''), 'a https://user@evil.com b')
  assert.ok(mentions('hey @ANNA!', 'Anna'))
  assert.ok(!mentions('hey @annabel', 'Anna') && !mentions('@anna', null))
  assert.ok(onlyEmoji('🔥🔥') && onlyEmoji('❤️') && !onlyEmoji('a🔥') && !onlyEmoji('🔥🔥🔥🔥') && !onlyEmoji('12'))
})

test('reactions: one per person and emoji, only the ones offered, and toggling', () => {
  const ref = refOf(newId(), A)
  const rows = [
    row(A, S, ['🔥', '🔥', '💡', '💩', 5], 1, true),
    row(B, S, ['🔥']),
    row(B, `${S}:${ref}`, ['😂', '🎨']),
    row(C, `${S}:nope`, ['😂']),
    row(C, 'nosite', ['🔥']),
    row(C, S, '🔥'),
    row(C, S, null),
  ]
  const r = reactionsFrom(rows)
  assert.deepEqual(r.get(S)!.map((x) => [x.emoji, x.by.length, x.mine]), [['🔥', 2, true], ['💡', 1, true]])
  assert.deepEqual(r.get(`${S}:${ref}`)!.map((x) => x.emoji), ['😂'])
  assert.equal(r.size, 2)
  assert.equal(reactionsFrom(rows, new Set([B])).get(S)![0].by.length, 1)
  assert.deepEqual(toggled(rows, S, '👍'), ['🔥', '🔥', '💡', '💩', '👍'])
  assert.deepEqual(toggled([row(A, S, ['🔥'], 1, true)], S, '🔥'), null)
  assert.deepEqual(toggled([], S, '🔥'), ['🔥'])
})

test('who is here: only lately, only in this room; typing fades first', () => {
  const now = 1_000_000
  const rows = [row(A, 'now', { s: S, y: 1 }, now - 3000), row(B, 'now', { s: S }, now - 60_000), row(C, 'now', { s: 'one-line-b7794' }, now), row(C, 'x', { s: S }, now)]
  assert.deepEqual(hereFrom(rows, S, now), { here: [A, B], typing: [A] })
  assert.deepEqual(hereFrom(rows, S, now + 10_000).typing, [])
  assert.deepEqual(hereFrom(rows, S, now + 200_000).here, [])
})
