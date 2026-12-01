import assert from 'node:assert/strict'
import { test } from 'node:test'
import { directory, placeOf } from './directory.ts'
import { SITES } from './siteList.ts'
import { siteFrom } from './talk.ts'

test('every known site has a chat page, and each appears once', () => {
  assert.ok(SITES.every((s) => siteFrom(s.url)), SITES.filter((s) => !siteFrom(s.url)).map((s) => s.url).join())
  const listing = (repo: string, url: string | null) => ({ owner: 'me', repo, description: 'd', repoUrl: '', avatar: '', stars: 0, pushedAt: '', language: null, url, viaShipyard: true, unchecked: false })
  const d = directory(
    [listing('taodrop', 'https://taodrop-x2274.ms.computer'), listing('mine', 'https://mine-a1111.ms.computer'), listing('dup', 'https://mine-a1111.ms.computer/'), listing('none', null)],
    [{ key: 'added-b2222', value: 1 }, { key: 'mine-a1111', value: 1 }, { key: '<x>', value: 1 }, { key: 'gone-c3333', value: null }, { key: 'odd-c3333', value: 'x' }],
    (r) => r.toUpperCase(),
  )
  const by = new Map(d.map((p) => [p.site, p]))
  assert.equal(by.size, d.length)
  assert.equal(by.get('taodrop-x2274')!.title, 'TaoDrop')
  assert.ok(by.get('taodrop-x2274')!.listing)
  assert.equal(by.get('mine-a1111')!.title, 'MINE')
  assert.ok(by.get('added-b2222')!.added && !by.get('mine-a1111')!.added)
  assert.equal(d.length, SITES.length + 2)
  assert.equal(placeOf('some-thing-z9999').title, 'Some Thing')
})
