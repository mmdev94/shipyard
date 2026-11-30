// "Add storage": one pull request that gives an app Shipyard Store — the
// library (shipyard-store/), its settings and a deploy workflow that carries
// the data across every redeploy. Static sites need nothing else; a Node
// server adds two lines, which are its author's to place.
import type { Report } from './checker/types.ts'
import { configFromReport } from './github/copy.ts'
import { WORKFLOW_PATH } from './setup.ts'
import { generateWorkflow, normalizePath, readWorkflowConfig } from './workflow.ts'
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

/** The page's side, ready to paste. */
export function storeSnippet(app: string, names: string[], mode: 'own' | 'shared'): string {
  return `<script type="module">
  import { openStore } from '/_store/client.mjs'

  const store = await openStore({ app: '${app}', collections: { ${names.map((n) => `${/-|^\d/.test(n) ? `'${n}'` : n}: '${mode}'`).join(', ')} } })

  // write: signed by this browser, sent to every replica
  await store.put('${names[0]}', crypto.randomUUID(), { text: 'Hello' })

  // read: called now, and again whenever anyone changes something
  store.subscribe('${names[0]}', (items) => console.log(items))
</script>`
}

/** A Node server's side. */
export function serverSnippet(): string {
  return `import { createStore } from './shipyard-store/server.mjs'
import { readConfig } from './shipyard-store/serve.mjs'

const store = createStore(readConfig())

// first thing in your request handler
// (Express: app.use(async (req, res, next) => (await store.handle(req, res)) || next()))
if (await store.handle(req, res)) return`
}

const appNameOf = (repo: string) => repo.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32).replace(/-+$/, '') || 'app'

export function storeFix(report: Report, lib: Record<string, string>, names: string[], mode: 'own' | 'shared'): Fix {
  const kind = storeKind(report)
  const d = report.detection
  const at = (p: string) => normalizePath(`${d.workingDir}/${p}`)
  const app = appNameOf(report.repo.repo)
  return {
    id: 'add-storage',
    title: 'Add storage',
    summary: `One pull request: the store (${Object.keys(lib).length} small files, no dependencies), its settings, and a deploy workflow that carries the data across every redeploy.${kind === 'static' ? ' The site is then served by the store’s small server instead of static hosting.' : ''}`,
    prTitle: 'Add storage (Shipyard Store)',
    prBody: `ms.computer has no database and no disk, so this adds **Shipyard Store**: data kept in the memory of the app’s three replicas and in its visitors’ browsers, signed by whoever wrote it, and carried across redeploys by the workflow.

- \`${at('shipyard-store/')}\` — the library. Plain JavaScript, no dependencies; read it, it’s yours.
- \`${at('store.config.json')}\` — the collections: ${names.map((n) => `\`${n}\``).join(', ')} (${mode === 'own' ? 'everyone writes their own entries, and only their author can change or delete one' : 'anyone can change any entry'}).
- \`${WORKFLOW_PATH}\` — reads the running app’s data before replacing it, and gives it to the new version.${kind === 'static' ? '\n- The site itself is unchanged, but it’s served by `shipyard-store/serve.mjs` (a small Node server) instead of static hosting.' : ''}

**In the page:**

\`\`\`html
${storeSnippet(app, names, mode)}
\`\`\`
${kind === 'node' ? `\n**In the server** (the one part this pull request can’t place for you):\n\n\`\`\`js\n${serverSnippet()}\n\`\`\`\n` : ''}
**What it isn’t:** everything stored is public, so no passwords or private data. Up to 16 KB per entry and 32 MB in all. If every replica is lost at once and no visitor who saw the data ever returns, it’s gone.

---
Opened with [Shipyard](https://github.com/mmdev94/shipyard). Review the diff before merging — nothing changes until you do.`,
    async build(read) {
      const had = await read(WORKFLOW_PATH)
      const own = had ? readWorkflowConfig(had)?.config : null
      if (own?.caddyfile) throw new Error('This site is served by Caddy with its own rules, which the store’s server can’t apply. Storage for those isn’t supported yet.')
      const out: FileChange[] = []
      const add = async (path: string, after: string) => {
        const before = await read(path)
        if (before !== after) out.push({ path, before, after })
      }
      for (const [name, text] of Object.entries(lib)) await add(at(`shipyard-store/${name}`), text)
      // Settings already there are the author's; never overwritten.
      const conf = at('store.config.json')
      if ((await read(conf)) === null) out.push({ path: conf, before: null, after: storeConfigFile(app, names, mode) })
      await add(WORKFLOW_PATH, generateWorkflow({ ...(own ?? configFromReport(report)), store: true }))
      return out
    },
  }
}

