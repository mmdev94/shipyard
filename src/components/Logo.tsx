import { useId } from 'react'

// Shipyard's own mark: a two-sail boat on a violet tile. Kept separate from
// the ms.computer logo — Shipyard is a community tool, not an official product.
export function Mark({ className = 'h-8 w-8' }: { className?: string }) {
  const id = useId().replace(/:/g, '')
  return (
    <svg viewBox="0 0 32 32" className={`shrink-0 ${className}`} aria-hidden>
      <defs>
        <linearGradient id={`${id}t`} x1="4" y1="2" x2="28" y2="30" gradientUnits="userSpaceOnUse">
          <stop stopColor="#a78bfa" />
          <stop offset=".5" stopColor="#7c5cff" />
          <stop offset="1" stopColor="#4f46e5" />
        </linearGradient>
        <linearGradient id={`${id}s`} x1="16" y1="6" x2="16" y2="22" gradientUnits="userSpaceOnUse">
          <stop stopColor="#fff" />
          <stop offset="1" stopColor="#fff" stopOpacity=".82" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="9" fill={`url(#${id}t)`} />
      <rect x=".5" y=".5" width="31" height="31" rx="8.5" fill="none" stroke="#fff" strokeOpacity=".22" />
      <path d="M16.9 6.2c3.6 3.3 5.7 7.6 6 12.3H16.9Z" fill={`url(#${id}s)`} />
      <path d="M15.1 9.6c-2.4 2.4-3.9 5.4-4.3 8.9h4.3Z" fill="#fff" fillOpacity=".62" />
      <path d="M7.5 20.6h17l-1.9 3.3a2 2 0 0 1-1.73 1H11.13a2 2 0 0 1-1.73-1Z" fill="#fff" />
    </svg>
  )
}

export function Logo({ light = false, tag = false }: { light?: boolean; tag?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <Mark className="h-8 w-8 drop-shadow-[0_2px_6px_rgb(124_92_255/0.35)]" />
      <span className="leading-none">
        <span className={`block text-[17px] font-semibold tracking-[-0.02em] ${light ? 'text-white' : 'text-ink'}`}>Shipyard</span>
        {tag && <span className="mt-1 block text-[11px] text-muted">for ms.computer</span>}
      </span>
    </span>
  )
}
