// "Add storage": one pull request that gives an app Shipyard Store — the
// library (shipyard-store/), its settings and a deploy workflow that carries
// the data across every redeploy. Static sites need nothing else; a Node
// server adds two lines, which are its author's to place.
import type { Report } from './checker/types.ts'
import { configFromReport } from './github/copy.ts'
import { WORKFLOW_PATH } from './setup.ts'
import { generateWorkflow, normalizePath, readWorkflowConfig, type WorkflowConfig } from './workflow.ts'
import type { FileChange, Fix } from './fixes.ts'

export type StoreKind = 'static' | 'node'

/** What the store can do for this repo; null when it can't help yet. */
export function storeKind(report: Report): StoreKind | null {
  if (report.verdict.kind === 'unsupported') return null
  const d = report.detection
  if (d.mode === 'static') return 'static'
  return d.packageManager !== 'none' ? 'node' : null
}

/** The collections people name: lowercase words, at most 8. */
export function parseCollections(text: string): string[] | null {
  const names = text.split(/[\s,]+/).filter(Boolean)
  if (!names.length || names.length > 8 || new Set(names).size !== names.length) return null
  return names.every((n) => /^[a-z0-9][a-z0-9-]{0,31}$/.test(n)) ? names : null
}

export function storeConfigFile(app: string, names: string[], mode: 'own' | 'shared'): string {
  return JSON.stringify({ app, collections: Object.fromEntries(names.map((n) => [n, mode])), admins: [] }, null, 2) + '\n'
}

/** The page's side, ready to paste. A bundler takes the library from the repo; a page without one takes it from the server. */
export function storeSnippet(app: string, modes: Record<string, string>, bundled = false): string {
  const names = Object.keys(modes)
  const body = `import { openStore } from '${bundled ? './shipyard-store/client.mjs' : '/_store/client.mjs'}'

const store = await openStore({ app: '${app}', collections: { ${names.map((n) => `${/-|^\d/.test(n) ? `'${n}'` : n}: '${modes[n]}'`).join(', ')} } })

// write: signed by this browser, sent to every replica
await store.put('${names[0]}', crypto.randomUUID(), { text: 'Hello' })

// read: called now, and again whenever anyone changes something
store.subscribe('${names[0]}', (items) => console.log(items))`
  return bundled ? `// the path is from the app's folder; adjust it to where this file is\n${body}` : `<script type="module">\n${body.replace(/^(?=.)/gm, '  ')}\n</script>`
}

/** A Node server's side. */
export function serverSnippet(): string {
  return `import { createStore, readConfig } from './shipyard-store/server.mjs'

const store = createStore(readConfig())

// first thing in your request handler
// (Express: app.use(async (req, res, next) => (await store.handle(req, res)) || next()))
if (await store.handle(req, res)) return`
}

const appNameOf = (repo: string) => repo.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32).replace(/-+$/, '') || 'app'

const MODE_TEXT = { own: 'everyone writes their own, and only their author can change or delete one', shared: 'anyone can change any entry' } as Record<string, string>

function prBody(kind: StoreKind, bundled: boolean, at: (p: string) => string, app: string, modes: Record<string, string>): string {
  return `ms.computer has no database and no disk, so this adds **Shipyard Store**: data kept in the memory of the app’s three replicas and in its visitors’ browsers, signed by whoever wrote it, and carried across redeploys by the workflow.

- \`${at('shipyard-store/')}\` — the library. Plain JavaScript, no dependencies; read it, it’s yours.
- \`${at('store.config.json')}\` — what it keeps: ${Object.entries(modes).map(([n, m]) => `\`${n}\` (${MODE_TEXT[m] ?? m})`).join('; ')}. Put your own key in \`admins\` (\`store.me\` in the browser) to be able to remove anyone’s entries.
- \`${WORKFLOW_PATH}\` — reads the running app’s data before replacing it and gives it to the new version. Each deploy also keeps a copy as a workflow artifact for 14 days.${kind === 'static' ? '\n- The site itself is unchanged, but it’s served by `shipyard-store/serve.mjs` (a small Node server) instead of static hosting.' : ''}

**In the page:**

\`\`\`${bundled ? 'js' : 'html'}
${storeSnippet(app, modes, bundled)}
\`\`\`
${kind === 'node' ? `\n**In the server** (the one part this pull request can’t place for you):\n\n\`\`\`js\n${serverSnippet()}\n\`\`\`\n` : ''}
**What it isn’t:** everything stored is public, so no passwords or private data. Up to 16 KB per entry, 1 MB per person and 32 MB in all. If every replica is lost at once, what comes back is the last deploy’s copy and what returning visitors still hold.

---
Opened with [Shipyard](https://github.com/mmdev94/shipyard). Review the diff before merging — nothing changes until you do.`
}

/** How the app uses the store once the change is in: what its page (and a Node server) are given. */
export interface StoreUse {
  app: string
  modes: Record<string, string>
  /** a static site with a build step imports the library from the repo */
  bundled: boolean
  kind: StoreKind
  /** the app's folder in the repo: "" at the root, else like "web/" */
  dir: string
}

/** The fix, plus how the app will use the store — updated by build() from what it read, like prBody. */
export interface StoreFix extends Fix {
  use: StoreUse
}

/**
 * `edited`: the deploy settings as edited on the check page (“What Shipyard
 * found”). A repo with no workflow yet gets them in place of the check's own
 * guess — the same settings the deploy panel there would commit.
 */
export function storeFix(report: Report, lib: Record<string, string>, names: string[], mode: 'own' | 'shared', edited?: WorkflowConfig): StoreFix {
  const kind = storeKind(report)
  const modes = Object.fromEntries(names.map((n) => [n, mode]))
  const app = appNameOf(report.repo.repo)
  const from = (cfg: { workingDir: string; mode: string; buildCommand: string }) => ({
    kind: (cfg.mode === 'static' ? 'static' : 'node') as StoreKind,
    bundled: cfg.mode === 'static' && Boolean(cfg.buildCommand),
    at: (p: string) => normalizePath(`${cfg.workingDir}/${p}`) + (p.endsWith('/') ? '/' : ''),
    dir: normalizePath(cfg.workingDir) === '.' ? '' : `${normalizePath(cfg.workingDir)}/`,
  })
  const first = from(edited ?? report.detection)
  const fix: StoreFix = {
    id: 'add-storage',
    title: 'Add storage',
    summary: `One pull request: the store (${Object.keys(lib).length} small files, no dependencies), its settings, and a deploy workflow that carries the data across every redeploy.${kind === 'static' ? ' The site is then served by the store’s small server instead of static hosting.' : ''}`,
    prTitle: 'Add storage (Shipyard Store)',
    prBody: prBody(first.kind, first.bundled, first.at, app, modes),
    use: { app, modes, bundled: first.bundled, kind: first.kind, dir: first.dir },
    async build(read) {
      const had = await read(WORKFLOW_PATH)
      // The repo's own deploy settings, when it has some, say where the app is.
      const own = (had ? readWorkflowConfig(had)?.config : null) ?? edited ?? configFromReport(report)
      if (own.caddyfile) throw new Error('This site is served by Caddy with its own rules, which the store’s server can’t apply. Storage for those isn’t supported yet.')
      const { kind, bundled, at, dir } = from(own)
      const out: FileChange[] = []
      const add = async (path: string, after: string) => {
        const before = await read(path)
        if (before !== after) out.push({ path, before, after })
      }
      for (const [name, text] of Object.entries(lib)) await add(at(`shipyard-store/${name}`), text)
      // Settings already there are the author's; never overwritten.
      const conf = at('store.config.json')
      const settings = await read(conf)
      let says = { app, modes: modes as Record<string, string> }
      if (settings === null) out.push({ path: conf, before: null, after: storeConfigFile(app, names, mode) })
      else {
        try {
          const c = JSON.parse(settings) as { app: string; collections: Record<string, string | { mode: string }> }
          says = { app: c.app, modes: Object.fromEntries(Object.entries(c.collections).map(([n, m]) => [n, typeof m === 'string' ? m : m.mode])) }
        } catch {
          throw new Error(`${conf} is already there but isn’t readable. Fix or remove it first.`)
        }
      }
      fix.prBody = prBody(kind, bundled, at, says.app, says.modes)
      fix.use = { app: says.app, modes: says.modes, bundled, kind, dir }
      await add(WORKFLOW_PATH, generateWorkflow({ ...own, store: true }))
      return out
    },
  }
  return fix
}
