// What the Storage page may claim: only numbers measured on a live app.
// Measured 2026-11-30 on an app on ms.computer with three replicas, from one
// machine: 20 writes with a second client watching, then two real redeploys
// with notes being written while they ran and nobody left to repair anything.

/** The public demo, once it has a permanent address. */
export const STORE_DEMO: string | null = null

export const STORE_PROOF: { value: string; label: string }[] = [
  { value: '0.4 s', label: 'for a write to be confirmed by all three replicas (median of 20; the slowest took 3.1 s)' },
  { value: '0.4 s', label: 'until another visitor’s page had it (median of 20; the slowest took 0.8 s)' },
  { value: '60 / 60', label: 'notes written before two redeploys were on every new replica afterwards, with no visitor’s help' },
  { value: '9 / 10', label: 'notes written while those deploys ran came along too. The tenth was written seconds before the old version stopped, by a page that was closed right after; an open page sends it again' },
]
