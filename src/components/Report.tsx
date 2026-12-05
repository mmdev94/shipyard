import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useSession } from '../lib/github/client.ts'
import { closeReport, collectContext, ISSUES, issueUrl, openReport, reportText, useReport, type ReportKind, type ReportPreset } from '../lib/report.ts'

const KINDS: { id: ReportKind; label: string; what: string; placeholder: string }[] = [
  { id: 'bug', label: 'Something’s broken', what: 'What happened?', placeholder: 'e.g. The check never finishes for my repo — it just keeps loading.' },
  { id: 'idea', label: 'Idea', what: 'What’s the idea?', placeholder: 'e.g. It would help if Shipyard could also deploy my Python app.' },
  { id: 'question', label: 'Question', what: 'Your question', placeholder: 'e.g. Do previews cost anything?' },
]

/** "Report this" next to an error message: opens the dialog with the error attached. */
export function ReportLink({ preset, className = '' }: { preset: ReportPreset; className?: string }) {
  return (
    <button type="button" onClick={() => openReport({ kind: 'bug', ...preset })} className={`underline underline-offset-2 hover:text-accent ${className}`}>
      Report this
    </button>
  )
}

/**
 * The small button on every page. It steps aside while the footer is on
 * screen: it would sit on the giant wordmark there, and the footer has a
 * "Report a problem" of its own. On a phone it also steps aside while the page
 * scrolls down, so it doesn't sit on what's being read or tapped, and comes
 * back on the way up. (It stays while the dialog is open, so the focus can
 * come back to it.)
 */
export function ReportButton() {
  // the footer is on screen; taken as so until it's been found, so the button fades in rather than out on a short page
  const [footer, setFooter] = useState(true)
  // a keyboard focus on it keeps it there: it isn't pulled from under the focus
  const [held, setHeld] = useState(false)
  useEffect(() => {
    const el = document.getElementById('footer')
    if (!el || !('IntersectionObserver' in window)) return void setFooter(false)
    const io = new IntersectionObserver((seen) => setFooter(seen[seen.length - 1].isIntersecting))
    io.observe(el)
    return () => io.disconnect()
  }, [])
  // a phone scrolling down (past the first screenful)
  const [reading, setReading] = useState(false)
  useEffect(() => {
    let last = window.scrollY
    const on = () => {
      const y = window.scrollY
      if (Math.abs(y - last) < 12) return
      setReading(y > last && y > 160 && window.innerWidth < 640)
      last = y
    }
    window.addEventListener('scroll', on, { passive: true })
    return () => window.removeEventListener('scroll', on)
  }, [])
  const away = (footer || reading) && !held
  return (
    <button
      type="button"
      onClick={() => openReport()}
      onFocus={(e) => setHeld(e.currentTarget.matches(':focus-visible'))}
      onBlur={() => setHeld(false)}
      aria-label="Report a problem"
      // away: no clicks, no focus, nothing for screen readers (the fade is off with reduced motion)
      inert={away}
      className={`t-button fixed bottom-4 right-4 z-40 flex items-center gap-2 rounded-full border border-line bg-surface/90 px-3 py-2 text-muted shadow-pop backdrop-blur transition-opacity duration-300 hover:text-ink sm:px-3.5 ${away ? 'pointer-events-none opacity-0' : ''}`}
    >
      <svg aria-hidden width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
        <path d="M12 7v4M12 14h.01" />
      </svg>
      {/* on a phone just the icon: the words would cover the page */}
      <span className="hidden sm:inline">Report a problem</span>
    </button>
  )
}

export function ReportDialog() {
  const { open, preset } = useReport()
  const session = useSession()
  const [kind, setKind] = useState<ReportKind>('bug')
  const [what, setWhat] = useState('')
  const [steps, setSteps] = useState('')
  const [include, setInclude] = useState(true)
  const [copied, setCopied] = useState(false)
  const box = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    if (!open) return
    setKind(preset.kind ?? 'bug')
    setCopied(false)
  }, [open, preset])

  // A native modal: the page behind can't be reached, Escape closes it, and
  // the focus goes back to what opened it. Closing it closes the report.
  useLayoutEffect(() => {
    const d = box.current
    if (!d) return
    if (open && !d.open) {
      d.showModal()
      // straight to the words (the kind is already picked)
      d.querySelector('textarea')?.focus()
    } else if (!open && d.open) d.close()
  }, [open])
  const close = () => box.current?.close()

  const context = useMemo(
    () =>
      open
        ? collectContext({
            hash: window.location.pathname + window.location.hash,
            commit: __COMMIT__,
            builtAt: __BUILT_AT__,
            ua: navigator.userAgent,
            viewport: [window.innerWidth, window.innerHeight],
            connected: Boolean(session),
            channel: __CHANNEL__,
            preset,
          })
        : [],
    [open, preset, session],
  )

  const k = KINDS.find((x) => x.id === kind)!
  const input = { kind, what, steps, context: include ? context : [] }
  const ready = what.trim().length > 0

  const send = () => {
    const w = window.open(issueUrl(input), '_blank')
    if (w) w.opener = null
  }
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(reportText(input))
      setCopied(true)
    } catch {
      /* clipboard blocked */
    }
  }

  return (
    // always there, so it can open and close natively; its contents only while open
    <dialog
      ref={box}
      data-enter="dialog"
      aria-label="Report a problem"
      onClose={closeReport}
      className="m-0 h-full max-h-none w-full max-w-none place-items-center overflow-hidden bg-transparent p-4 text-ink backdrop:bg-transparent open:grid"
    >
      {open && (
        <>
          {/* the shade: a click on it closes the dialog (a keyboard has Escape and Close) */}
          <div aria-hidden onClick={close} className="absolute inset-0 bg-black/45" />
          <div className="rounded-xl relative max-h-[92vh] w-full max-w-[560px] overflow-y-auto border border-line bg-surface p-6 shadow-2xl" data-lenis-prevent>
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="t-title">Report a problem</h2>
                <p className="t-small mt-1 text-muted">First version — every report helps. Thank you!</p>
              </div>
              <button type="button" onClick={close} className="t-button rounded-lg border border-line px-3 py-1.5 hover:border-ink/30">
                Close
              </button>
            </div>

            <div className="mt-5 grid grid-cols-3 gap-2" role="radiogroup" aria-label="Kind of report">
              {KINDS.map((x) => (
                <button
                  key={x.id}
                  type="button"
                  role="radio"
                  aria-checked={kind === x.id}
                  onClick={() => setKind(x.id)}
                  className={`t-button rounded-lg border px-2 py-2.5 ${kind === x.id ? 'border-accent bg-accentSoft text-accentText' : 'border-line text-ink2 hover:border-ink/30'}`}
                >
                  {x.label}
                </button>
              ))}
            </div>

            <label className="mt-5 block">
              <span className="t-label text-ink">{k.what}</span>
              <textarea
                value={what}
                onChange={(e) => setWhat(e.target.value)}
                rows={4}
                placeholder={k.placeholder}
                className="t-small rounded-lg mt-1.5 w-full border border-line px-3 py-2.5 outline-none focus:border-accent"
              />
            </label>
            <label className="mt-3 block">
              <span className="t-label text-ink">{kind === 'bug' ? 'What were you doing?' : 'Anything else?'} <span className="text-muted">(optional)</span></span>
              <textarea value={steps} onChange={(e) => setSteps(e.target.value)} rows={2} className="t-small rounded-lg mt-1.5 w-full border border-line px-3 py-2.5 outline-none focus:border-accent" />
            </label>

            <div className="rounded-lg mt-4 border border-line bg-bg2 p-3">
              <label className="t-small flex cursor-pointer items-center gap-2 text-ink2">
                <input type="checkbox" checked={include} onChange={(e) => setInclude(e.target.checked)} className="accent-accent" />
                Add these details (they help me fix it faster)
              </label>
              <pre className={`font-mono t-fine mt-2 whitespace-pre-wrap ${include ? 'text-ink2' : 'text-muted line-through'}`}>{context.join('\n')}</pre>
              <p className="t-fine mt-2 text-muted">No token, no account details, nothing from your repos except what’s shown here.</p>
            </div>

            <div className="mt-5 flex flex-wrap items-center gap-2">
              <button type="button" onClick={send} disabled={!ready} className="t-button rounded-lg border border-accent bg-accent px-4 py-2.5 text-white hover:bg-accentHover disabled:opacity-50">
                Open it on GitHub ↗
              </button>
              <button type="button" onClick={copy} disabled={!ready} className="t-button rounded-lg border border-line px-4 py-2.5 text-ink2 hover:border-ink/30 disabled:opacity-50">
                {copied ? 'Copied ✓ — paste it in Discord' : 'Copy for Discord'}
              </button>
            </div>
            <p className="t-fine mt-3 text-muted">
              GitHub opens with everything filled in — nothing is sent until you press <em>Submit</em> there (a free GitHub account is
              needed). No account? Copy it into the competition Discord instead.{' '}
              <a href={ISSUES} target="_blank" rel="noopener" className="text-accent underline underline-offset-2">See what’s already reported ↗</a>
            </p>
          </div>
        </>
      )}
    </dialog>
  )
}
