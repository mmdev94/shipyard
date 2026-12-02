// What someone wrote while adding a site: waiting for them on its page.
const KEY = (site: string) => `shipyard:talk:draft:${site}`
export function keepDraft(site: string, text: string) {
  try {
    if (text.trim()) sessionStorage.setItem(KEY(site), text.slice(0, 4000))
  } catch {
    /* private window: it's only a convenience */
  }
}
export function takeDraft(site: string): string {
  try {
    const t = sessionStorage.getItem(KEY(site)) ?? ''
    sessionStorage.removeItem(KEY(site))
    return t
  } catch {
    return ''
  }
}
