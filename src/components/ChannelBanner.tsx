const PRODUCTION = 'https://shipyard-h0413.ms.computer'

/** On the v2 preview site only: says so, and points to the stable version. */
export function ChannelBanner() {
  if (!__CHANNEL__) return null
  return (
    <div className="t-fine relative z-50 bg-ink px-4 py-2 text-center text-bg">
      <span className="t-label mr-2 rounded bg-accent px-1.5 py-0.5 text-white">{__CHANNEL__} preview</span>
      New features being tested here — some may break.{' '}
      <a href={`${PRODUCTION}/#${window.location.pathname}`} className="underline underline-offset-2 hover:text-accent">
        Use the stable Shipyard →
      </a>
    </div>
  )
}
