import { ErrorMessage } from '@/components/ErrorMessage'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import { reasonText } from '@/lib/reasons'
import { useModelChoice } from '@/lib/useModelChoice'
import { type Session, usePostMessage, useSessionControl } from './api'
import { useWorkText } from './messages'
import { TodoList } from './TodoList'

const ACT = 'pointer-coarse:min-h-11'

/** Under the thread, how the last session ended when there is something to do about it: it failed
 *  or was stopped (Continue), or it reached a limit and answered with what it had (Go further). */
export function SessionEnd({
  workId,
  session,
  onHow,
  onAct,
}: {
  workId: string
  session: Session
  onHow: (sessionId: string) => void
  onAct: () => void
}) {
  const t = useWorkText()
  const { lang } = useI18n()
  const resume = useSessionControl(workId, 'resume')
  const post = usePostMessage(workId)
  const { model } = useModelChoice()
  const partial = session.status === 'done' && !!session.stopped_by
  if (session.status !== 'failed' && !partial) return null
  const stopped = session.reason === 'stopped'
  const act = (run: () => void) => () => {
    onAct()
    run()
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      {!partial && !!session.todo?.length && (
        <div className="basis-full">
          <TodoList items={session.todo} />
        </div>
      )}
      {partial ? (
        <p role="status" className="t-ui text-soft">
          {t('work.partial')}
        </p>
      ) : (
        <p role="status" className={stopped ? 't-ui text-soft' : 't-ui text-vermilion'}>
          {!stopped && `${t('work.live.failed')} `}
          {session.reason
            ? reasonText(session.reason, lang)
            : session.stopped_by && t(`work.stopped.${session.stopped_by}`)}{' '}
          <button
            type="button"
            className="underline underline-offset-2"
            onClick={() => onHow(session.id)}
          >
            {t('work.how')}
          </button>
        </p>
      )}
      {partial ? (
        <Button
          variant="outline"
          size="sm"
          className={ACT}
          disabled={post.isPending}
          onClick={act(() => post.mutate({ message: t('work.further_msg'), files: [], model }))}
        >
          {t('work.further')}
        </Button>
      ) : (
        session.can_resume && (
          <Button
            variant="outline"
            size="sm"
            className={ACT}
            disabled={resume.isPending}
            onClick={act(() => resume.mutate(session.id))}
          >
            {t('work.continue')}
          </Button>
        )
      )}
      <ErrorMessage error={resume.error ?? post.error} />
    </div>
  )
}
