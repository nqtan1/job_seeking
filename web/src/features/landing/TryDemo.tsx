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
import {
  RECORDED_EVENTS,
  RECORDED_RISK,
  RECORDED_SIGNS,
  RESULT_KEY,
  USED_KEY,
  RISKS,
  type Shown,
  type Why,
} from './lib'
import { Result } from './TryResult'

type StepEvent = components['schemas']['StepEvent']

const MAX = 4000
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
  const [crowded, setCrowded] = useState(false) // the burst limit: try again shortly
  const [shown, setShown] = useState<Shown | null>(() => (usedHere() ? recorded('used') : null))

  async function run() {
    track('demo_started')
    setBusy(true)
    setCrowded(false)
    const { data, error, response } = await api
      .POST('/api/v1/demo/run', { body: { text } })
      .catch(() => ({ data: undefined, error: undefined, response: undefined }))
    setBusy(false)
    if (!data) {
      track('demo_blocked')
      // the day's cap is `quota_exceeded`; any other 429 is the burst window
      const capped = (error as { code?: string } | undefined)?.code === 'quota_exceeded'
      if (response?.status === 429 && !capped) setCrowded(true)
      else setShown(recorded(capped ? 'full' : 'failed'))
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
      <p className="text-sm text-muted-foreground">{t('landing.try.ai')}</p>
      {live && (
        <div className="space-y-2">
          <Label htmlFor="try-text">{t('landing.try.label')}</Label>
          <Textarea
            id="try-text"
            value={text}
            maxLength={MAX}
            disabled={busy || !!shown}
            onChange={(e) => setText(e.target.value)}
            aria-describedby="try-privacy"
            className="min-h-32 bg-background"
          />
          <p id="try-privacy" className="text-sm text-muted-foreground">
            {t('landing.try.private')}
          </p>
        </div>
      )}
      {crowded && (
        <p role="alert" className="text-sm text-destructive">
          {t('landing.try.busy')}
        </p>
      )}
      {!shown && (
        <Button onClick={() => void run()} disabled={busy || !text.trim()}>
          {t('landing.try.run')}
        </Button>
      )}
      {busy && <StepEvents events={WAITING} live />}
      {shown && <Result shown={shown} />}
      {shown && (
        <Link to="/signin?mode=signup" className={buttonVariants()}>
          {shown.why ? t('landing.sign_up') : t('landing.try.save')}
        </Link>
      )}
    </div>
  )
}
