import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pct, statusIndex, statusOfSite } from './siteStatus.ts'

const site = (url: string, last: { up: boolean; at: string } | null, h: unknown[] = []) => ({ url, name: 'x', repo: null, source: 'list', last, h, up24: 1, up7: 1, checks24: 1, ttfb50: 1, ttfb90: 1, wait50: 1, replica24: 1, incidents: [], takeovers: [] })
test('a site’s status: up, down, stale, never checked; seen up once is enough to be listed', () => {
  const now = '2026-12-02T12:00:00Z'
  const idx = statusIndex({ sites: [site('https://a-a1111.ms.computer', { up: true, at: '2026-12-02T11:56:00Z' }), site('https://b-b2222.ms.computer', { up: false, at: '2026-12-02T11:56:00Z' }, [[3, 1, 100, 1]]), site('https://c-c3333.ms.computer', { up: false, at: '2026-12-01T11:56:00Z' }), site('nonsense', null)] } as never)
  assert.deepEqual(statusOfSite(idx, now, 'a-a1111').health, 'up')
  const b = statusOfSite(idx, now, 'b-b2222')
  assert.deepEqual([b.health, b.seenUp], ['down', true])
  const c = statusOfSite(idx, now, 'c-c3333')
  assert.deepEqual([c.health, c.seenUp], ['unknown', false])
  assert.deepEqual(statusOfSite(idx, now, 'd-d4444'), { health: 'unchecked', s: null, seenUp: false })
  assert.deepEqual([pct(1), pct(0.99951), pct(0.9994), pct(0.5), pct(null)], ['100%', '100%', '99.9%', '50.0%', '—'])
})
