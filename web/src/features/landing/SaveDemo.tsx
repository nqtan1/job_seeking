import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { registerMessages, useT } from '@/i18n'
import { landing } from '@/i18n/messages/landing'
import { track } from '@/lib/analytics'
import { api } from '@/lib/api/client'
import { unwrap } from '@/lib/api/unwrap'
import { describeError } from '@/lib/problem'
import { toast } from '@/lib/toast'
import { RESULT_KEY } from './lib'

registerMessages(landing)

const read = () => {
  try {
    return sessionStorage.getItem(RESULT_KEY)
  } catch {
    return null
  }
}

/** On Home after sign-up: keep the free try's result as a Note (ADR 0047), once. */
export function SaveDemo() {
  const t = useT()
  const [body, setBody] = useState(read)
  const [error, setError] = useState('')
  if (!body) return null

  async function save() {
    try {
      unwrap(
        await api.POST('/api/v1/notes', { body: { title: t('landing.saved.note'), body: body! } }),
      )
    } catch (e) {
      setError(describeError(e))
      return
    }
    track('demo_saved_after_signup')
    toast(t('landing.saved.done'))
    forget()
  }

  function forget() {
    sessionStorage.removeItem(RESULT_KEY)
    setBody(null)
  }

  return (
    <section
      aria-label={t('landing.saved.title')}
      className="space-y-2 rounded-lg border p-3 text-sm"
    >
      <p className="font-medium">{t('landing.saved.title')}</p>
      <p className="text-muted-foreground">{t('landing.saved.text')}</p>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button size="sm" onClick={() => void save()}>
          {t('landing.saved.save')}
        </Button>
        <Button size="sm" variant="ghost" onClick={forget}>
          {t('landing.saved.dismiss')}
        </Button>
      </div>
    </section>
  )
}
