// What the Storage page may claim: only numbers measured on a live app.
// Measured 2026-11-30 on an app on ms.computer with three replicas, from one
// machine in Asia: 20 writes with a second client watching, then one real
// redeploy with notes being written while it ran and nobody left to repair it.

/** The public demo, once it has a permanent address. */
export const STORE_DEMO: string | null = null

export const STORE_PROOF: { value: string; label: string }[] = [
  { value: '0.4 s', label: 'for a write to be confirmed by all three replicas (median of 20; the slowest took 4.7 s)' },
  { value: '0.4 s', label: 'until another visitor’s page had it (median of 20; the slowest took 2.1 s)' },
  { value: '30 / 30', label: 'notes written before a redeploy were on every new replica after it, with no visitor’s help' },
  { value: '5 / 6', label: 'notes written during that redeploy came along too. The sixth was written in the last seconds before the old version stopped, and its writer had closed the page; an open page sends it again' },
]
