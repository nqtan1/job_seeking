import { ErrorMessage } from '@/components/ErrorMessage'
import { useWorkText } from './messages'

/** Why a work was not deleted: the agent still works on it, said in words, or the usual error. */
export function DeleteError({ error }: { error: unknown }) {
  const t = useWorkText()
  return (error as { code?: string } | null)?.code === 'session_running' ? (
    <p role="alert" className="t-ui text-ink">
      {t('work.delete_busy')}
    </p>
  ) : (
    <ErrorMessage error={error} />
  )
}
