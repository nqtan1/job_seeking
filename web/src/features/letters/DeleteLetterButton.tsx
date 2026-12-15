import { ConfirmButton } from '@/components/ConfirmButton'
import { ErrorMessage } from '@/components/ErrorMessage'
import { useT } from '@/i18n'
import { useDeleteLetter } from './api'

/** Two clicks: "Delete", then "Confirm delete" (nothing is undone by one stray click). */
export function DeleteLetterButton({
  id,
  onDeleted,
  quiet,
}: {
  id: string
  onDeleted?: () => void
  /** A ghost button in red (beside a page's main actions). */
  quiet?: boolean
}) {
  const t = useT()
  const del = useDeleteLetter()
  return (
    <>
      <ConfirmButton
        label={t('letters.delete')}
        confirmLabel={t('letters.delete.confirm')}
        pendingLabel={t('letters.delete.deleting')}
        pending={del.isPending}
        variant={quiet ? 'ghost' : undefined}
        className={quiet ? 'text-destructive hover:text-destructive' : undefined}
        onConfirm={() => del.mutate(id, { onSuccess: onDeleted })}
      />
      <ErrorMessage error={del.error} />
    </>
  )
}
