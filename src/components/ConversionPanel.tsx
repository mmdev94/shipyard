import { openReport } from '../lib/report.ts'
import { Logo } from './Logo'
import { MotionSwitch } from './MotionSwitch'

const COLUMNS: { title: string; links: [string, string, boolean?][] }[] = [
  { title: 'Product', links: [['Check a repo', '/'], ['Templates', '/new'], ['Showcase', '/showcase'], ['My sites', '/sites']] },
  { title: 'Docs', links: [['What runs on ms.computer', '/rules'], ['Storage', '/storage'], ['Why ms.computer', '/proof'], ['Move a site', '/move'], ['Motion', '/motion']] },
  {
    title: 'Community',
    links: [
      ['ms.computer', 'https://ms.computer', true],
      ['Source on GitHub', `https://github.com/${__REPO__}`, true],
      ['Discord', 'https://discord.gg/52fa9qHFfJ', true],
      ['X', 'https://x.com/ms_computer', true],
    ],
  },
]

/** The footer on every page. */
export function ConversionPanel() {
  return (
    <footer className="border-t border-line px-5 pb-10 pt-12 md:px-8">
      <div className="mx-auto grid max-w-shell gap-10 md:grid-cols-[1.4fr_repeat(3,1fr)]">
        <div>
          <Logo />
          <p className="mt-4 max-w-[34ch] text-[13px] leading-relaxed text-muted">
            Community-built for the ms.computer website competition. Not an official ms.computer product.
          </p>
          <button type="button" onClick={() => openReport()} className="mt-4 text-[13px] font-medium text-ink2 underline decoration-line underline-offset-4 hover:decoration-ink">
            Report a problem
          </button>
          {/* animations: follow the system, or on / off for this browser */}
          <div className="mt-5 flex flex-wrap items-center gap-2 text-[13px] text-muted">
            <span>Animations</span>
            <MotionSwitch />
          </div>
        </div>
        {COLUMNS.map((c) => (
          <div key={c.title}>
            <p className="text-[13px] font-medium text-ink">{c.title}</p>
            <ul className="mt-3 grid gap-2">
              {c.links.map(([label, to, out]) => (
                <li key={label}>
                  <a href={to} {...(out ? { target: '_blank', rel: 'noopener' } : {})} className="text-[13px] text-muted transition-colors hover:text-ink">
                    {label}
                    {out ? ' ↗' : ''}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </footer>
  )
}
