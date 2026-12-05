// Links and snippets for the four setup steps. Everything is a plain GitHub URL
// — Shipyard's server only keeps the public list of deploys and never sees a token.

export const WORKFLOW_PATH = '.github/workflows/ms-computer.yml'
// the site's root, whatever page it's on (links made here keep the "#/…" form, which every version of Shipyard opens)
export const SITE = typeof window !== 'undefined' ? `${window.location.origin}/` : ''

const enc = encodeURIComponent

/**
 * GitHub's "create new file" page with the path filled in. GitHub refuses URLs
 * over ~7 KB (414/500), and the workflow is ~16 KB encoded, so the YAML goes on
 * the clipboard and the user pastes it — the whole workflow stays in their repo.
 */
export function newWorkflowUrl(owner: string, repo: string, branch: string): string {
  return `https://github.com/${owner}/${repo}/new/${branch.split('/').map(enc).join('/')}?filename=${enc(WORKFLOW_PATH)}`
}

/** Fine-grained token template: only Secrets + Variables write, 7 days. The user picks the repo. */
export function setupTokenUrl(owner: string, repo: string): string {
  const q = new URLSearchParams({
    name: `Shipyard setup · ${repo}`.slice(0, 40),
    description: `One-time token for the first ms.computer deploy of ${owner}/${repo}. Lets the workflow save the app's identity as a repo secret and variable. Safe to delete after the first deploy.`,
    target_name: owner,
    expires_in: '7',
    secrets: 'write',
    actions_variables: 'write',
  })
  return `https://github.com/settings/personal-access-tokens/new?${q}`
}

/**
 * Token for one-click deploys and the dashboard. Everything Shipyard does
 * through the API needs exactly these — nothing account-wide, no Administration
 * (so it can't delete or rename repos), and it expires in a week, or when the
 * days the visitor chose to stay connected run out if that's later.
 */
export const CONNECT_PERMISSIONS = [
  ['contents', 'write', 'commit the workflow file, and read private repos you check'],
  ['workflows', 'write', 'GitHub requires it for files in .github/workflows'],
  ['secrets', 'write', 'save the one-time setup secret, then delete it'],
  ['actions_variables', 'write', 'read whether an app already exists'],
  ['actions', 'write', 'start, redeploy and take down runs'],
  ['pull_requests', 'write', 'open “Fix it for me” and “Add storage” pull requests, and merge the one-click storage one (only when you click it)'],
] as const

/**
 * How many days the token itself lives: as long as the visitor stays
 * connected, but never under 7 — a first deploy saves it as the
 * SHIPYARD_SETUP_TOKEN secret, and its run mustn't find it expired. GitHub
 * takes 1 to 366.
 */
export const tokenDays = (keepDays: number | null) => Math.min(366, Math.max(7, keepDays ?? 0))

/**
 * GitHub wants every token's name to be different, so a new one (to replace
 * the last) gets the time it was made: "Shipyard 2026-12-05 14:05".
 */
export function tokenName(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `Shipyard ${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())} ${p(now.getHours())}:${p(now.getMinutes())}`
}

export function connectTokenUrl(owner?: string, keepDays: number | null = null, now = new Date()): string {
  const q = new URLSearchParams({
    name: tokenName(now),
    description: 'Lets Shipyard on ms.computer commit a deploy workflow, open and merge the pull requests you ask for, and manage its Actions secrets. Kept in your browser only.',
    expires_in: String(tokenDays(keepDays)),
    ...(owner ? { target_name: owner } : {}),
  })
  for (const [perm, level] of CONNECT_PERMISSIONS) q.set(perm, level)
  return `https://github.com/settings/personal-access-tokens/new?${q}`
}

export const newSecretUrl = (owner: string, repo: string) =>
  `https://github.com/${owner}/${repo}/settings/secrets/actions/new`
export const actionsUrl = (owner: string, repo: string) =>
  `https://github.com/${owner}/${repo}/actions/workflows/ms-computer.yml`
export const badgeImage = (owner: string, repo: string) =>
  `https://github.com/${owner}/${repo}/actions/workflows/ms-computer.yml/badge.svg`

export function badgeMarkdown(owner: string, repo: string): string {
  return `[![Deploy to ms.computer](${badgeImage(owner, repo)})](${SITE}#/track/${owner}/${repo})`
}
