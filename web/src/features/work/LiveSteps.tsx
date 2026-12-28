import { useI18n } from '@/i18n'
import { reasonText } from '@/lib/reasons'
import type { RunView } from '@/lib/useRunEvents'
import { cn } from 'cn'
import { Agents } from './Agents'
import { useStepName, useWorkText } from './messages'
import { TodoList } from './TodoList'

const STATE = {
  running: 'text-vermilion motion-safe:animate-pulse',
  waiting: 'text-group-personal',
  ok: 'text-group-job',
  failed: 'text-vermilion',
} as const

/** The running session's steps as they arrive (a running step pulses unless motion is reduced),
 *  and the session's state in words. */
export function LiveSteps({ view }: { view: RunView }) {
  const t = useWorkText()
  const name = useStepName()
  const { lang } = useI18n()
  const ended = view.state === 'done' || view.state === 'failed'
  // a step still "deciding" when the session ended was the one that wrote the answer
  const steps = view.steps.filter((s) => !(ended && s.state === 'running'))
  const code = (view.error as { code?: string } | null)?.code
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
      <p
        role="status"
        className={cn('t-ui', view.state === 'failed' ? 'text-vermilion' : 'text-soft')}
      >
        {t(`work.live.${view.state}`)}
        {view.state === 'failed' && code && ` ${reasonText(code, lang)}`}
      </p>
    </section>
  )
}
