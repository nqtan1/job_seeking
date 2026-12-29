import { ErrorMessage } from '@/components/ErrorMessage'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import { reasonText } from '@/lib/reasons'
import type { RunView } from '@/lib/useRunEvents'
import { cn } from 'cn'
import { Agents } from './Agents'
import { useSessionControl } from './api'
import { useStepName, useWorkText } from './messages'
import { TodoList } from './TodoList'

const STATE = {
  running: 'text-vermilion motion-safe:animate-pulse',
  waiting: 'text-group-personal',
  ok: 'text-group-job',
  failed: 'text-vermilion',
} as const

/** The running session's steps as they arrive (a running step pulses unless motion is reduced),
 *  and the session's state in words, with Stop while it goes on. */
export function LiveSteps({
  workId,
  sessionId,
  view,
  onAct,
}: {
  workId: string
  sessionId: string
  view: RunView
  /** Called as Stop is pressed, so the focus has a place to go when the button leaves. */
  onAct: () => void
}) {
  const t = useWorkText()
  const stop = useSessionControl(workId, 'stop')
  const name = useStepName()
  const { lang } = useI18n()
  const failed = view.state === 'failed'
  const ended = failed || view.state === 'done'
  // a step still "deciding" when the session ended was the one that wrote the answer
  const steps = view.steps.filter((s) => !(ended && s.state === 'running'))
  const code = (view.error as { code?: string } | null)?.code
  const busy = steps.some((s) => s.state === 'running' && s.reason === 'ai_busy')
  return (
    <section aria-label={t('work.live')} className="space-y-3 border-t border-rule pt-3">
      <TodoList items={view.todo ?? []} />
      <p className="t-caps text-soft">{t('work.live')}</p>
      <ol className="space-y-1">
        {steps.map((s, i) => (
          <li key={s.id} className="t-ui flex flex-wrap items-baseline gap-x-3">
            <span className="w-5 font-display text-lg text-vermilion">{i + 1}</span>
            <span className="flex-1 text-ink">{name(s.title, s.tool_id)}</span>
            <span className={STATE[s.state]}>{t(`work.st.${s.state}`)}</span>
            {s.thought && <p className="basis-full pl-8 text-soft italic">{s.thought}</p>}
            {!!s.agents?.length && (
              <div className="mt-1 basis-full pl-8">
                <Agents agents={s.agents} />
              </div>
            )}
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p
          role="status"
          className={cn('t-ui', failed && code !== 'stopped' ? 'text-vermilion' : 'text-soft')}
        >
          {code !== 'stopped' && t(`work.live.${view.state}`)}
          {failed && code && ` ${reasonText(code, lang)}`}
          {busy && ` ${reasonText('ai_busy', lang)}`}
        </p>
        {!ended && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="pointer-coarse:min-h-11"
            disabled={stop.isPending}
            onClick={() => {
              onAct()
              stop.mutate(sessionId)
            }}
          >
            {t('work.stop')}
          </Button>
        )}
      </div>
      <ErrorMessage error={stop.error} />
    </section>
  )
}
