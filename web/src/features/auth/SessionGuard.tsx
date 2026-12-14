import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import type { MultiFactorResolver } from 'firebase/auth'
import { Modal } from '@/components/Modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useT, type Key } from '@/i18n'
import { useMe } from '@/features/settings/api'
import { TotpCodeForm } from '@/features/auth/TwoStep'
import {
  answerTotp,
  authErrorKey,
  isRemembered,
  reauthenticate,
  signOut,
  totpChallenge,
  usesPassword,
} from '@/lib/auth'
import { auth } from '@/lib/firebase'
import {
  broadcastSignOut,
  registerEndSession,
  setEndReason,
  useIdleSession,
  useSignOutBroadcast,
  type EndReason,
} from '@/lib/session'
import { registerReauthDialog } from '@/lib/stepup'

function ReauthDialog() {
  const t = useT()
  const [done, setDone] = useState<((ok: boolean) => void) | null>(null)
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [challenge, setChallenge] = useState<MultiFactorResolver | null>(null)

  useEffect(() => {
    registerReauthDialog((cb) => {
      setPassword('')
      setError(undefined)
      setChallenge(null)
      setDone(() => cb)
    })
    return () => registerReauthDialog(undefined)
  }, [])

  const finish = (ok: boolean) => {
    done?.(ok)
    setDone(null)
  }
  const attempt = async (fn: () => Promise<void>, failed?: Key) => {
    setBusy(true)
    setError(undefined)
    try {
      await fn()
      finish(true)
    } catch (e) {
      const next = totpChallenge(e) // two-step account: the password or Google was right
      if (next) setChallenge(next)
      else setError(t(failed ?? authErrorKey(e)))
    } finally {
      setBusy(false)
    }
  }
  const confirm = () => attempt(() => reauthenticate(password), 'auth.reauth_failed')
  return (
    <Modal open={done !== null} label={t('auth.confirm_title')} onClose={() => finish(false)}>
      {challenge ? (
        <div className="space-y-4">
          <h2 className="text-lg font-semibold">{t('auth.confirm_title')}</h2>
          <p className="text-sm text-muted-foreground">{t('auth.totp.prompt')}</p>
          <TotpCodeForm
            busy={busy}
            error={error}
            submitLabel={t('auth.totp.verify')}
            onSubmit={(code) => attempt(() => answerTotp(challenge, code))}
            onCancel={() => finish(false)}
          />
        </div>
      ) : (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            void confirm()
          }}
        >
          <h2 className="text-lg font-semibold">{t('auth.confirm_title')}</h2>
          <p className="text-sm text-muted-foreground">{t('auth.confirm_text')}</p>
          {usesPassword() && (
            <div className="space-y-1">
              <Label htmlFor="reauth-password">{t('auth.password')}</Label>
              <Input
                id="reauth-password"
                type="password"
                autoComplete="current-password"
                autoFocus
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => finish(false)}>
              {t('auth.cancel')}
            </Button>
            <Button type="submit" disabled={busy || (usesPassword() && !password)}>
              {usesPassword() ? t('auth.confirm') : t('auth.google')}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  )
}

/** Mounted once inside the signed-in app: idle timer + warning, tab sync, step-up dialog. */
export function SessionGuard() {
  const t = useT()
  const me = useMe()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const policy = me.data?.session
  const limit = policy ? (isRemembered() ? policy.idle_minutes_remembered : policy.idle_minutes) : 0

  // Kept in a ref: the registrations below must not be torn down on every navigation.
  const leaveRef = useRef<(reason: EndReason) => Promise<void>>(async () => {})
  useEffect(() => {
    leaveRef.current = async (reason) => {
      setEndReason(reason)
      qc.clear() // nothing of this account stays in memory
      if (reason !== 'other-tab') broadcastSignOut()
      await signOut().catch(() => {})
      navigate('/signin', { replace: true })
    }
  })
  useEffect(() => {
    registerEndSession((reason) => void leaveRef.current(reason))
    return () => registerEndSession(undefined)
  }, [])
  useSignOutBroadcast(() => void leaveRef.current('other-tab'))
  // Signed out (any path: menu, idle, other tab): the free try's result must not be offered to
  // the next person on this tab. A literal, not landing/lib's RESULT_KEY: keeps that chunk lazy.
  useEffect(
    () => () => {
      if (!auth.currentUser) sessionStorage.removeItem('demo-result')
    },
    [],
  )

  const idle = useIdleSession(limit, limit > 0)
  const minutes = Math.floor(idle.secondsLeft / 60)
  const seconds = String(idle.secondsLeft % 60).padStart(2, '0')
  return (
    <>
      <Modal open={idle.state === 'warning'} label={t('auth.stay_title')}>
        <div className="space-y-4" role="alertdialog" aria-describedby="idle-text">
          <h2 className="text-lg font-semibold">{t('auth.stay_title')}</h2>
          <p id="idle-text" className="text-sm text-muted-foreground">
            {t('auth.idle_a')}{' '}
            <span aria-live="polite">
              {minutes}:{seconds}
            </span>{' '}
            {t('auth.idle_b')}
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => void leaveRef.current('idle')}>
              {t('auth.sign_out_now')}
            </Button>
            <Button autoFocus onClick={idle.touch}>
              {t('auth.stay')}
            </Button>
          </div>
        </div>
      </Modal>
      <ReauthDialog />
    </>
  )
}
