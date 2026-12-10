import { useState } from 'react'
import { Link } from 'react-router'
import { Button, buttonVariants } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { StepEvents } from '@/features/helpers/StepEvents'
import { useT } from '@/i18n'
import { track } from '@/lib/analytics'
import { api } from '@/lib/api/client'
import type { components } from '@/lib/api/schema'
import { RECORDED_EVENTS, RECORDED_RISK, RECORDED_SIGNS, RESULT_KEY, USED_KEY } from './lib'

type StepEvent = components['schemas']['StepEvent']
type Shown = { events: StepEvent[]; risk: string; signs: string[]; why?: Why }
type Why = 'used' | 'full' | 'failed'

const MAX = 4000
const RISKS = ['low', 'medium', 'high'] as const
const WAITING: StepEvent[] = [{ at: 0, kind: 'plan', status: 'running' }] // the agent plans first

function store(where: Storage, key: string, value: string) {
  try {
    where.setItem(key, value)
  } catch {
    /* private mode: the limit and the save after sign-up are best effort */
  }
}

const usedHere = () => {
  try {
    return localStorage.getItem(USED_KEY) === '1'
  } catch {
    return false
  }
}

/** The free try on the public page (ADR 0047): one live run per browser, else a recorded one. */
export function TryDemo() {
  const t = useT()
  const recorded = (why: Why): Shown => ({
    events: RECORDED_EVENTS,
    risk: RECORDED_RISK,
    signs: RECORDED_SIGNS.map((k) => t(k)),
    why,
  })
  const [text, setText] = useState(() => t('landing.try.sample'))
  const [busy, setBusy] = useState(false)
  const [shown, setShown] = useState<Shown | null>(() => (usedHere() ? recorded('used') : null))

  async function run() {
    track('demo_started')
    setBusy(true)
    const { data, response } = await api
      .POST('/api/v1/demo/run', { body: { text } })
      .catch(() => ({ data: undefined, response: undefined }))
    setBusy(false)
    if (!data) {
      track('demo_blocked')
      setShown(recorded(response?.status === 429 ? 'full' : 'failed'))
      return
    }
    track('demo_done')
    const risk = String(data.result.risk ?? '')
    const signs = Array.isArray(data.result.signs) ? data.result.signs.map(String) : []
    store(localStorage, USED_KEY, '1')
    const known = RISKS.find((r) => r === risk)
    const level = known ? t(`landing.try.risk.${known}`) : risk
    // what is kept after sign-up: the verdict, then the job ad it was about
    const kept = [`${t('landing.try.risk')}: ${level}`, ...signs].join('\n- ')
    store(sessionStorage, RESULT_KEY, `${kept}\n\n---\n${text}`)
    setShown({ events: data.events, risk, signs })
  }

  const live = !shown?.why
  return (
    <div className="space-y-4">
      <p className="text-muted-foreground">{t('landing.try.lead')}</p>
      <p className="font-medium">{t('landing.try.limit')}</p>
      {live && (
        <div className="space-y-2">
          <Label htmlFor="try-text">{t('landing.try.label')}</Label>
          <Textarea
            id="try-text"
            value={text}
            maxLength={MAX}
            disabled={busy || !!shown}
            onChange={(e) => setText(e.target.value)}
            className="min-h-32 bg-background"
          />
        </div>
      )}
      {!shown && (
        <Button onClick={() => void run()} disabled={busy || !text.trim()}>
          {t('landing.try.run')}
        </Button>
      )}
      {busy && <StepEvents events={WAITING} live />}
      {shown && <Result shown={shown} />}
      {shown && (
        <Link to="/signin" className={buttonVariants()}>
          {shown.why ? t('landing.sign_up') : t('landing.try.save')}
        </Link>
      )}
    </div>
  )
}

function Result({ shown }: { shown: Shown }) {
  const t = useT()
  const risk = RISKS.find((r) => r === shown.risk)
  return (
    <div role="status" className="space-y-3 rounded-xl border bg-card p-4 text-card-foreground">
      {shown.why && (
        <p className="text-sm">
          <span className="me-2 rounded-full border px-2 py-0.5 text-xs font-medium">
            {t('landing.try.recorded')}
          </span>
          {t(`landing.try.${shown.why}`)}
        </p>
      )}
      <StepEvents events={shown.events} />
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
    </div>
  )
}
