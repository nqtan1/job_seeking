import { ConfirmButton } from '@/components/ConfirmButton'
import { ErrorMessage } from '@/components/ErrorMessage'
import { toast } from '@/lib/toast'
import { useSearchState } from '@/lib/useSearchState'
import { useArchiveFlow } from './api'
import { useAutomateText } from './messages'

/** Archive this flow (two clicks): it leaves the list and the screen goes back to it; past runs stay. */
export function ArchiveFlow({ id }: { id: string }) {
  const t = useAutomateText()
  const [, set] = useSearchState(['flow', 'step', 'run'] as const)
  const archive = useArchiveFlow(id)
  return (
    <div className="space-y-2">
      <p className="t-ui text-soft">{t('a.archive_hint')}</p>
      <ConfirmButton
        label={t('a.archive')}
        confirmLabel={t('a.archive_confirm')}
        cancelLabel={t('a.cancel')}
        pending={archive.isPending}
        onConfirm={(reset) =>
          archive.mutate(undefined, {
            onSuccess: () => (toast(t('a.archived')), set({ flow: '', step: '', run: '' })),
            onSettled: reset,
          })
        }
      />
      <ErrorMessage error={archive.error} />
    </div>
  )
}
