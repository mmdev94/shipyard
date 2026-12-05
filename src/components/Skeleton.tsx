import type { ReactNode } from 'react'

// Placeholders in the shape of what's coming, instead of "Loading…" text.
// Screen readers still hear what's being waited for.

/** One grey shape. */
export function Bone({ className = '' }: { className?: string }) {
  return <span aria-hidden className={`block animate-pulse rounded-md bg-line/70 ${className}`} />
}

function Waiting({ label, className = '', children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <div role="status" aria-live="polite" aria-busy="true" className={className}>
      <span className="sr-only">{label}</span>
      {children}
    </div>
  )
}

/** A list: a mark and two lines per row (deploy steps, sites, checks). */
export function RowsSkeleton({ label, rows = 4, className = '' }: { label: string; rows?: number; className?: string }) {
  return (
    <Waiting label={label} className={`divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface ${className}`}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-4 px-5 py-4">
          <Bone className="h-8 w-8 shrink-0 rounded-full" />
          <div className="flex-1 space-y-2">
            <Bone className={`h-3.5 ${i % 2 ? 'w-1/3' : 'w-2/5'}`} />
            <Bone className={`h-3 ${i % 2 ? 'w-3/5' : 'w-1/2'} opacity-70`} />
          </div>
          <Bone className="hidden h-7 w-20 sm:block" />
        </div>
      ))}
    </Waiting>
  )
}

/** A row of cards (replicas, sites). */
export function CardsSkeleton({ label, cards = 3, className = '' }: { label: string; cards?: number; className?: string }) {
  return (
    <Waiting label={label} className={`grid gap-4 sm:grid-cols-2 lg:grid-cols-3 ${className}`}>
      {Array.from({ length: cards }, (_, i) => (
        <div key={i} className="space-y-3 rounded-xl border border-line bg-surface p-5">
          <Bone className="h-3.5 w-1/3" />
          <Bone className="h-3 w-4/5 opacity-70" />
          <Bone className="h-3 w-2/3 opacity-70" />
        </div>
      ))}
    </Waiting>
  )
}

/** A panel of text (a report, a check). */
export function PanelSkeleton({ label, className = '' }: { label: string; className?: string }) {
  return (
    <Waiting label={label} className={`space-y-3 rounded-xl border border-line bg-surface p-6 ${className}`}>
      <Bone className="h-5 w-1/3" />
      <Bone className="h-3.5 w-full opacity-70" />
      <Bone className="h-3.5 w-11/12 opacity-70" />
      <Bone className="h-3.5 w-3/4 opacity-70" />
      <div className="grid gap-3 pt-3 sm:grid-cols-3">
        <Bone className="h-16" />
        <Bone className="h-16" />
        <Bone className="h-16" />
      </div>
    </Waiting>
  )
}

/** A few lines inside something that's already there. */
export function LinesSkeleton({ label, lines = 3, className = '' }: { label: string; lines?: number; className?: string }) {
  return (
    <Waiting label={label} className={`space-y-2 ${className}`}>
      {Array.from({ length: lines }, (_, i) => (
        <Bone key={i} className={`h-3 ${['w-2/3', 'w-1/2', 'w-3/5', 'w-2/5'][i % 4]}`} />
      ))}
    </Waiting>
  )
}
