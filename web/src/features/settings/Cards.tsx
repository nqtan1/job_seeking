import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Panel } from '@/components/Panel'
import { FileButton } from '@/components/PrivateFile'
import { Skeleton } from '@/components/Skeleton'
import { StatusBadge } from '@/components/StatusBadge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useI18n, useT } from '@/i18n'
import { useTask } from '@/lib/api/tasks'
import { signOut } from '@/lib/auth'
import { useStepUp } from '@/lib/stepup'
import { useMe } from '@/lib/me'
import {
  useAiCalls,
  useDeleteAccount,
  useRevokeSessions,
  useSetReminders,
  useSetWeeklyGoal,
  useStartExport,
} from './api'

// The settings cards, shared by the old Settings page and the Daybook one (same logic, two layouts).

/** Runs `action` after a recent sign-in (asks again only when the last one is too old). */
function useGuard() {
  const stepUp = useStepUp()
  const [denied, setDenied] = useState(false)
  const guard = async (action: () => void) => {
    setDenied(false)
    if (await stepUp.recent()) action()
    else setDenied(true)
  }
  return { guard, denied }
}

function Denied() {
  const t = useT()
  return (
    <p role="alert" className="text-sm text-destructive">
      {t('settings.denied')}
    </p>
  )
}

const CONFIRM_WORD = 'DELETE'

export function RemindersCard() {
  const t = useT()
  const me = useMe()
  const set = useSetReminders()
  const goal = useSetWeeklyGoal()
  return (
    <Panel title={t('settings.rem.title')} description={t('settings.rem.desc')}>
      <label className="flex items-center gap-2 text-sm pointer-coarse:min-h-11">
        <input
          type="checkbox"
          className="pointer-coarse:size-5"
          checked={me.data?.email_reminders ?? true}
          disabled={me.isPending || set.isPending}
          onChange={(e) => set.mutate(e.target.checked)}
        />
        {t('settings.rem.send')}
      </label>
      {set.isError && <ErrorMessage error={set.error} />}
      <label className="flex items-center gap-2 text-sm pointer-coarse:min-h-11">
        <input
          type="checkbox"
          className="pointer-coarse:size-5"
          checked={me.data?.weekly_goal != null}
          disabled={me.isPending || goal.isPending}
          onChange={(e) => goal.mutate(e.target.checked ? 3 : null)}
        />
        {t('settings.rem.goal')}
      </label>
      {goal.isError && <ErrorMessage error={goal.error} />}
    </Panel>
  )
}

export function AiActivityCard() {
  const { t, locale } = useI18n()
  const calls = useAiCalls()
  return (
    <Panel title={t('settings.ai.title')} description={t('settings.ai.desc')}>
      {calls.isError && <ErrorMessage error={calls.error} />}
      {calls.data?.length === 0 && (
        <p className="text-sm text-muted-foreground">{t('settings.ai.none')}</p>
      )}
      <ul className="space-y-1 text-sm">
        {calls.data?.slice(0, 10).map((c, i) => (
          <li key={i} className="flex flex-wrap justify-between gap-2">
            <span>
              {c.feature.split('@')[0].replace('_', ' ')}
              {c.status === 'error' && t('settings.ai.failed')}
            </span>
            <span className="text-muted-foreground tabular-nums">
              {t('settings.ai.row', {
                when: new Date(c.at).toLocaleString(locale),
                tokens: c.input_tokens + c.output_tokens,
              })}
            </span>
          </li>
        ))}
      </ul>
    </Panel>
  )
}

export function ExportCard() {
  const t = useT()
  const start = useStartExport()
  const step = useGuard()
  const task = useTask(start.data?.task_id)
  const running = start.isPending || task.data?.status === 'queued'
  return (
    <Panel title={t('settings.export.title')} description={t('settings.export.desc')}>
      <Button disabled={running} onClick={() => step.guard(() => start.mutate())}>
        {running ? t('settings.export.preparing') : t('settings.export.request')}
      </Button>
      {step.denied && <Denied />}
      {start.isError && <ErrorMessage error={start.error} />}
      {task.isError && <ErrorMessage error={task.error} />}
      {task.data?.status === 'failed' && (
        <p role="alert" className="text-sm text-destructive">
          {t('settings.export.failed')}
        </p>
      )}
      {task.data?.status === 'done' && task.data.download_url && (
        <FileButton
          save
          path={task.data.download_url}
          name={task.data.filename ?? 'export.zip'}
          className="min-h-6 text-primary underline"
        >
          {t('settings.export.download')}
        </FileButton>
      )}
    </Panel>
  )
}

export function SessionsCard() {
  const t = useT()
  const revoke = useRevokeSessions()
  const step = useGuard()
  const qc = useQueryClient()
  return (
    <Panel title={t('settings.sessions.title')} description={t('settings.sessions.desc')}>
      {step.denied && <Denied />}
      {revoke.isError && <ErrorMessage error={revoke.error} />}
      <Button
        variant="outline"
        disabled={revoke.isPending}
        onClick={() =>
          step.guard(() =>
            revoke.mutate(undefined, {
              onSuccess: async () => {
                qc.clear()
                await signOut().catch(() => {})
              },
            }),
          )
        }
      >
        {t('settings.sessions.button')}
      </Button>
    </Panel>
  )
}

export function DeleteCard() {
  const t = useT()
  const del = useDeleteAccount()
  const step = useGuard()
  const qc = useQueryClient()
  const [typed, setTyped] = useState('')
  return (
    <Panel
      title={t('settings.delete.title')}
      description={t('settings.delete.desc')}
      className="border-destructive/50"
    >
      <Label htmlFor="confirm">{t('settings.delete.confirm', { word: CONFIRM_WORD })}</Label>
      <Input
        id="confirm"
        value={typed}
        autoComplete="off"
        onChange={(e) => setTyped(e.target.value)}
      />
      {step.denied && <Denied />}
      {del.isError && <ErrorMessage error={del.error} />}
      <Button
        variant="destructive"
        disabled={typed !== CONFIRM_WORD || del.isPending}
        onClick={() =>
          step.guard(() =>
            del.mutate(undefined, {
              onSuccess: async () => {
                qc.clear() // no cached data of the deleted account stays in memory
                await signOut().catch(() => {}) // the Firebase user is already gone server-side
              },
            }),
          )
        }
      >
        {del.isPending ? t('settings.delete.deleting') : t('settings.delete.button')}
      </Button>
    </Panel>
  )
}

export function AccountCard() {
  const t = useT()
  const me = useMe()
  return (
    <Panel title={t('settings.account')}>
      {me.isPending && <Skeleton className="h-5 w-48" />}
      {me.isError && <ErrorMessage error={me.error} />}
      {me.data && (
        <p className="break-all">{t('settings.signed_in_as', { email: me.data.user.email })}</p>
      )}
      <p className="flex flex-wrap items-center gap-2">
        {t('settings.plan')} <StatusBadge tone="info">{t('settings.free')}</StatusBadge>
        <span className="text-muted-foreground">{t('settings.plan_hint')}</span>
      </p>
    </Panel>
  )
}
