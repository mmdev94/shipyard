// Vite-only: bundles /templates/** as text into a lazily loaded chunk.
const ALL = import.meta.glob('/templates/**/*', { query: '?raw', import: 'default' }) as Record<string, () => Promise<string>>

export async function loadTemplateFiles(id: string): Promise<Record<string, string>> {
  const prefix = `/templates/${id}/`
  const entries = Object.entries(ALL).filter(([p]) => p.startsWith(prefix))
  if (!entries.length) throw new Error(`Unknown template: ${id}`)
  const files: Record<string, string> = {}
  await Promise.all(entries.map(async ([p, load]) => (files[p.slice(prefix.length)] = await load())))
  // the wall keeps its notes with the storage library
  if (id === 'wall') for (const [name, text] of Object.entries(await loadStoreFiles())) files[`shipyard-store/${name}`] = text
  return files
}

// The storage library, as text, for the "Add storage" pull request.
const STORE = import.meta.glob('/shipyard-store/*.mjs', { query: '?raw', import: 'default' }) as Record<string, () => Promise<string>>

export async function loadStoreFiles(): Promise<Record<string, string>> {
  return Object.fromEntries(await Promise.all(Object.entries(STORE).map(async ([p, load]) => [p.split('/').pop()!, await load()] as const)))
}
