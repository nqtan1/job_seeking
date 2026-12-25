import { ErrorMessage } from '@/components/ErrorMessage'
import { useWorkText } from './messages'

/** Why a work was not deleted: the agent still works on it, said in words, or the usual error. */
export function DeleteError({ error }: { error: unknown }) {
  const t = useWorkText()
  const busy = (error as { code?: string } | null)?.code === 'session_running'
  return <ErrorMessage error={error} text={busy ? t('work.delete_busy') : undefined} />
}
