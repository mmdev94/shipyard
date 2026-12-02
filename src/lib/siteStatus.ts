// A site's status for the showcase: what the probe (Watchtower, part of
// Shipyard) saw. It checks every listed ms.computer site every 5 minutes from
// GitHub's servers; a visitor's browser can't, since ms.computer sites don't
// let other pages read their answers.
import type { SiteSummary, Summary } from './watch/model.ts'

export type Health = 'up' | 'down' | 'unknown' | 'unchecked'

export interface SiteStatus {
  health: Health
  /** the probe's numbers; null when it hasn't checked this site yet */
  s: SiteSummary | null
  /** seen up at least once in the last 7 days */
  seenUp: boolean
}

export function statusIndex(summary: Summary | null | undefined): Map<string, SiteSummary> {
  const out = new Map<string, SiteSummary>()
  for (const s of summary?.sites ?? []) {
    try {
      out.set(new URL(s.url).hostname.replace(/\.ms\.computer$/, ''), s)
    } catch {
      /* not an address */
    }
  }
  return out
}

export function statusOfSite(index: Map<string, SiteSummary>, generated: string | undefined, site: string): SiteStatus {
  const s = index.get(site) ?? null
  if (!s) return { health: 'unchecked', s: null, seenUp: false }
  const seenUp = Boolean(s.last?.up) || s.h.some((x) => x !== null && x[1] > 0)
  if (!s.last || !generated || Date.parse(generated) - Date.parse(s.last.at) > 30 * 60_000) return { health: 'unknown', s, seenUp }
  return { health: s.last.up ? 'up' : 'down', s, seenUp }
}

export const pct = (x: number | null) => (x === null ? '—' : x >= 0.9995 ? '100%' : `${(Math.floor(x * 1000) / 10).toFixed(1)}%`)
export const secs = (ms: number | null) => (ms === null ? '—' : ms < 1000 ? `${(ms / 1000).toFixed(2)} s` : `${(ms / 1000).toFixed(1)} s`)
