import { StepEvents } from '@/features/helpers/StepEvents'
import { useT } from '@/i18n'
import { RISKS, useLoop, type Shown } from './lib'

const STEP_MS = 500 // the answer's steps, replayed so the run feels live

/** The free try's answer: its steps played one by one (ADR 0047), then the verdict. */
export function Result({ shown }: { shown: Shown }) {
  const t = useT()
  const risk = RISKS.find((r) => r === shown.risk)
  const n = shown.events.length
  const played = useLoop(n, STEP_MS, null) // reduced motion: all at once
  const k = shown.why ? n : played // a recorded example is shown whole
  const events = shown.events.slice(0, k)
  if (k < n) events.push({ ...shown.events[k], status: 'running', ms: null })
  return (
    <div
      role="status"
      aria-busy={k < n}
      className="space-y-3 rounded-xl border bg-card p-4 text-card-foreground"
    >
      {shown.why && (
        <p className="text-sm">
          <span className="me-2 rounded-full border px-2 py-0.5 text-xs font-medium">
            {t('landing.try.recorded')}
          </span>
          {t(`landing.try.${shown.why}`)}
        </p>
      )}
      <StepEvents events={events} live={k < n} />
      {k === n && <Verdict shown={shown} risk={risk} />}
    </div>
  )
}

function Verdict({ shown, risk }: { shown: Shown; risk?: (typeof RISKS)[number] }) {
  const t = useT()
  return (
    <>
      <p>
        <span className="font-medium">{t('landing.try.risk')}: </span>
        {risk ? t(`landing.try.risk.${risk}`) : shown.risk}
      </p>
      <div>
        <p className="font-medium">{t('landing.try.signs')}</p>
        {shown.signs.length ? (
          <ul className="list-disc space-y-1 ps-5">
            {shown.signs.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">{t('landing.try.none')}</p>
        )}
      </div>
      <p className="text-xs text-muted-foreground">{t('landing.try.ai')}</p>
    </>
  )
}
