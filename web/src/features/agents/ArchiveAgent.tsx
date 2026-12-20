import { ConfirmButton } from '@/components/ConfirmButton'
import { ErrorMessage } from '@/components/ErrorMessage'
import { toast } from '@/lib/toast'
import { useArchiveAgent } from './api'
import { useAgentsText } from './messages'

/** Archive this agent (two clicks): it leaves the list; its past runs and the flows that use it stay. */
export function ArchiveAgent({ id, onDone }: { id: string; onDone: () => void }) {
  const t = useAgentsText()
  const archive = useArchiveAgent(id)
  return (
    <div className="space-y-2">
      <p className="t-ui text-soft">{t('agents.archive_hint')}</p>
      <ConfirmButton
        label={t('agents.archive')}
        confirmLabel={t('agents.archive_confirm')}
        cancelLabel={t('agents.cancel')}
        pending={archive.isPending}
        onConfirm={(reset) =>
          archive.mutate(undefined, {
            onSuccess: () => (toast(t('agents.archived')), onDone()),
            onSettled: reset,
          })
        }
      />
      <ErrorMessage error={archive.error} />
    </div>
  )
}
