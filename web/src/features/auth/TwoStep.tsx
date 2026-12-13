import { useId, useReducer, useState } from 'react'
import { ConfirmButton } from '@/components/ConfirmButton'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useT, type Key } from '@/i18n'
import { authErrorKey, finishTotp, hasTotp, removeTotp, startTotp } from '@/lib/auth'
import { ensureRecentAuth } from '@/lib/stepup'

/** The 6-digit code from the authenticator app: at sign-in, in the "confirm it is you" dialog,
 *  and when setting it up. */
export function TotpCodeForm({
  busy,
  error,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  busy: boolean
  error?: string
  submitLabel: string
  onSubmit: (code: string) => void
  onCancel?: () => void
}) {
  const t = useT()
  const id = useId()
  const [code, setCode] = useState('')
  const ready = /^\d{6}$/.test(code)
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault()
        if (ready) onSubmit(code)
      }}
    >
      <div className="space-y-1">
        <Label htmlFor={id}>{t('auth.totp.code')}</Label>
        <Input
          id={id}
          inputMode="numeric"
          autoComplete="one-time-code"
          autoFocus
          value={code}
          aria-invalid={!!error}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
        />
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        {onCancel && (
          <Button type="button" variant="outline" onClick={onCancel}>
            {t('auth.cancel')}
          </Button>
        )}
        <Button type="submit" disabled={busy || !ready}>
          {submitLabel}
        </Button>
      </div>
    </form>
  )
}

type Setup = Awaited<ReturnType<typeof startTotp>>
const DENIED = Symbol('step-up cancelled')

/** Settings card: turn two-step sign-in on (authenticator app) or off. Both need a fresh sign-in,
 *  which Firebase also demands. */
export function TwoStepCard({ maxAgeSeconds }: { maxAgeSeconds: number }) {
  const t = useT()
  const [, refresh] = useReducer((n: number) => n + 1, 0)
  const [setup, setSetup] = useState<Setup>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<Key>()
  const [done, setDone] = useState<Key>()

  const run = async (fn: () => Promise<unknown>, ok?: Key) => {
    setBusy(true)
    setError(undefined)
    setDone(undefined)
    try {
      await fn()
      setDone(ok)
    } catch (e) {
      setError(e === DENIED ? 'settings.denied' : authErrorKey(e))
    } finally {
      setBusy(false)
      refresh()
    }
  }
  const recent = async () => {
    if (!(await ensureRecentAuth(maxAgeSeconds))) throw DENIED
  }
  const on = hasTotp()

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('auth.totp.title')}</CardTitle>
        <CardDescription>{t('auth.totp.desc')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <p>
          {t('auth.totp.app')}{' '}
          <span className="text-sm text-muted-foreground">
            {on ? t('auth.methods.on') : t('auth.methods.off')}
          </span>
        </p>
        {on ? (
          <ConfirmButton
            variant="outline"
            label={t('auth.totp.remove')}
            confirmLabel={t('auth.totp.remove_confirm')}
            disabled={busy}
            onConfirm={() =>
              run(async () => {
                await recent()
                await removeTotp()
              }, 'auth.totp.removed')
            }
          />
        ) : setup ? (
          <div className="space-y-3">
            <p className="text-sm">{t('auth.totp.step_key')}</p>
            <code className="block rounded bg-muted p-2 font-mono text-sm break-all select-all">
              {setup.secret.secretKey}
            </code>
            <a className="text-sm underline" href={setup.link}>
              {t('auth.totp.open_app')}
            </a>
            <TotpCodeForm
              busy={busy}
              submitLabel={t('auth.totp.turn_on')}
              onCancel={() => setSetup(undefined)}
              onSubmit={(code) =>
                run(async () => {
                  await finishTotp(setup.secret, code)
                  setSetup(undefined)
                }, 'auth.totp.added')
              }
            />
          </div>
        ) : (
          <Button
            variant="outline"
            disabled={busy}
            onClick={() =>
              run(async () => {
                await recent()
                setSetup(await startTotp())
              })
            }
          >
            {t('auth.totp.start')}
          </Button>
        )}
        <p role="status" className="text-sm text-muted-foreground empty:hidden">
          {done ? t(done) : ''}
        </p>
        <p role="alert" className="text-sm text-destructive empty:hidden">
          {error ? t(error) : ''}
        </p>
      </CardContent>
    </Card>
  )
}
