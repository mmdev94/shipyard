// The picture on a site's card. In order: a screenshot Shipyard keeps
// (siteList), the preview picture the site names itself (og:image, read by the
// probe every 5 minutes), one somebody gave when they shared it ("pictures" in
// Shipyard Store: a picture found on the site, or a screenshot they uploaded),
// then the live site in a frame when it allows that, else a plain card.
import { useMemo } from 'react'
import { useRows, type Item, type Store } from './deploys.ts'
import { siteUrl } from './talk.ts'

/** What's kept per site and person: the address of a picture on the site, or a small image. */
export type Picture = { u: string } | { d: string }

/** Store entries are at most 16 KB; this leaves room for the rest of the entry. */
export const MAX_DATA = 15_000

/** The picture's address if this entry is one Shipyard will show for that site. */
export function pictureSrc(site: string, v: unknown): string | null {
  if (!v || typeof v !== 'object') return null
  const p = v as Record<string, unknown>
  if (typeof p.u === 'string') {
    try {
      const u = new URL(p.u)
      // only a picture on the site itself
      return u.protocol === 'https:' && u.hostname === new URL(siteUrl(site)).hostname ? u.href : null
    } catch {
      return null
    }
  }
  if (typeof p.d === 'string' && p.d.length <= MAX_DATA && /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(p.d)) return p.d
  return null
}

/** site → picture: the first one given, from people not hidden. */
export function picturesFrom(rows: Item[], hidden: ReadonlySet<string> = new Set()): Map<string, string> {
  const out = new Map<string, { src: string; at: number }>()
  for (const r of rows) {
    if (hidden.has(r.by)) continue
    const src = pictureSrc(r.key, r.value)
    if (!src) continue
    const had = out.get(r.key)
    if (!had || r.at < had.at) out.set(r.key, { src, at: r.at })
  }
  return new Map([...out].map(([k, v]) => [k, v.src]))
}

export function usePictures(store: Store | null | undefined, hidden?: ReadonlySet<string>) {
  const rows = useRows(store, 'pictures')
  return useMemo(() => picturesFrom(rows, hidden), [rows, hidden])
}

// the usual places a site keeps its link-preview picture
const GUESSES = ['/og.png', '/og-image.png', '/og.jpg', '/og-card.jpg', '/og.webp', '/share.png', '/social.png', '/preview.png', '/opengraph-image.png', '/cover.png']

/** Whether an address is a picture of a useful size (loading a picture needs no permission). */
function loads(src: string, timeout = 8000): Promise<boolean> {
  return new Promise((resolve) => {
    const img = new Image()
    const t = setTimeout(() => done(false), timeout)
    const done = (ok: boolean) => {
      clearTimeout(t)
      img.onload = img.onerror = null
      resolve(ok)
    }
    img.onload = () => done(img.naturalWidth >= 200 && img.naturalHeight >= 100)
    img.onerror = () => done(false)
    img.referrerPolicy = 'no-referrer'
    img.src = src
  })
}

/**
 * Looks for a site's preview picture: the one the probe read from the page,
 * else the usual addresses. A browser can't read another site's page, but it
 * can load a picture from it.
 */
export async function findPicture(site: string, known?: string | null): Promise<string | null> {
  if (known && (await loads(known))) return known
  const base = siteUrl(site).replace(/\/$/, '')
  // the first one that loads wins; none at all only once every guess has answered
  return new Promise((resolve) => {
    let left = GUESSES.length
    for (const g of GUESSES)
      void loads(base + g).then((ok) => {
        if (ok) resolve(base + g)
        else if (--left === 0) resolve(null)
      })
  })
}

/** A screenshot, made small enough to keep: WebP, 16:10, shrunk until it fits. */
export async function shrinkPicture(file: File): Promise<string> {
  if (!/^image\//.test(file.type)) throw new Error('That isn’t a picture.')
  if (file.size > 20 * 1024 * 1024) throw new Error('That picture is over 20 MB.')
  const bitmap = await createImageBitmap(file)
  try {
    for (const [w, q] of [
      [800, 0.72], [800, 0.55], [640, 0.6], [640, 0.45], [560, 0.45], [480, 0.45], [480, 0.3], [400, 0.3],
    ] as const) {
      const h = Math.round((w * 10) / 16)
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const g = canvas.getContext('2d')!
      // cover the 16:10 frame, keeping the top (where a page's header is)
      const scale = Math.max(w / bitmap.width, h / bitmap.height)
      const dw = bitmap.width * scale
      g.imageSmoothingQuality = 'high'
      g.drawImage(bitmap, (w - dw) / 2, 0, dw, bitmap.height * scale)
      const data = canvas.toDataURL('image/webp', q)
      // browsers without WebP encoding give PNG back; try JPEG then
      const out = data.startsWith('data:image/webp') ? data : canvas.toDataURL('image/jpeg', q)
      if (out.length <= MAX_DATA) return out
    }
  } finally {
    bitmap.close()
  }
  throw new Error('That picture has too much detail to keep small. Try a simpler screenshot.')
}
