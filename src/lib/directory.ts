// Every ms.computer site the showcase can open: the ones we know, the repos
// tagged on GitHub, and the ones people added. One entry per site.
import type { Listing } from './showcase'
import { HIDDEN, SITES } from './siteList.ts'
import { isSite, siteFrom, siteTitle, siteUrl, type Row } from './talk.ts'

export interface Place {
  site: string
  url: string
  title: string
  author?: string
  desc?: string
  img?: string
  tag?: string
  listing?: Listing
  /** only someone's word that it exists */
  added?: boolean
}

export const hiddenSite = (site: string) => HIDDEN.has(site)
const KNOWN = new Map(SITES.flatMap((s) => { const site = siteFrom(s.url); return site ? [[site, s] as const] : [] }))

export const known = (site: string) => KNOWN.has(site)

export function placeOf(site: string): Place {
  const k = KNOWN.get(site)
  return { site, url: siteUrl(site), title: k?.title ?? siteTitle(site), author: k?.author, desc: k?.desc, img: k?.img, tag: k?.tag }
}

export function directory(listings: Listing[], added: Pick<Row, 'key' | 'value'>[], name: (repo: string) => string): Place[] {
  const out = new Map<string, Place>()
  for (const l of listings) {
    const site = l.url ? siteFrom(l.url) : null
    if (!site || out.has(site)) continue
    const k = placeOf(site)
    out.set(site, { ...k, title: KNOWN.has(site) ? k.title : name(l.repo), author: l.owner, desc: l.description ?? k.desc, listing: l })
  }
  for (const site of KNOWN.keys()) if (!out.has(site)) out.set(site, placeOf(site))
  for (const r of added) if (r.value === 1 && isSite(r.key) && !out.has(r.key)) out.set(r.key, { ...placeOf(r.key), added: true })
  return [...out.values()].filter((p) => !HIDDEN.has(p.site))
}
