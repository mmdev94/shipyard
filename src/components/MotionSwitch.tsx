import { motionPref, reduced, setMotionPref, systemReduced, type MotionPref } from '../lib/motionPref'

/**
 * Animations: follow the system, or On / Off for this browser. Choosing
 * reloads the page so everything starts again under the new choice.
 */
export function MotionSwitch({ className = '' }: { className?: string }) {
  const pref = motionPref()
  const options: [MotionPref, string, string][] = [
    ['system', 'System', systemReduced() ? 'Follow my system (it asks for less motion)' : 'Follow my system (it allows motion)'],
    ['on', 'On', 'Always animate in this browser'],
    ['off', 'Off', 'Never animate in this browser'],
  ]
  return (
    <div role="radiogroup" aria-label="Animations" className={`inline-flex rounded-full border border-line bg-bg2/70 p-0.5 text-[12.5px] ${className}`}>
      {options.map(([value, label, title]) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={pref === value}
          title={title}
          onClick={() => pref !== value && setMotionPref(value)}
          className={`rounded-full px-2.5 py-1 font-medium transition-colors ${pref === value ? 'bg-surface text-ink shadow-card' : 'text-muted hover:text-ink'}`}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

/** One sentence on what's happening now, and the one button that matters. */
export function MotionStatus() {
  const pref = motionPref()
  const still = reduced()
  const sys = systemReduced()
  if (pref === 'system' && sys)
    return (
      <div className="rounded-2xl border border-accent/40 bg-accentSoft/40 p-5 md:flex md:items-center md:justify-between md:gap-6">
        <p className="text-[15px] leading-relaxed text-ink2">
          <strong className="font-semibold text-ink">Your system asks for less motion, so Shipyard keeps still for you.</strong> On Windows that’s Settings → Accessibility →
          Visual effects → Animation effects. To see the animations anyway, turn them on for this browser.
        </p>
        <button type="button" onClick={() => setMotionPref('on')} className="btn-primary mt-4 shrink-0 px-5 py-2.5 text-[15px] md:mt-0">
          Turn animations on
        </button>
      </div>
    )
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-line bg-surface p-5">
      <p className="text-[15px] text-ink2">
        {pref === 'on' && 'Animations are on for this browser, whatever your system asks for.'}
        {pref === 'off' && 'Animations are off for this browser.'}
        {pref === 'system' && 'Animations are on, following your system.'}
        {still ? ' Nothing below will move.' : ''}
      </p>
      <MotionSwitch />
    </div>
  )
}
