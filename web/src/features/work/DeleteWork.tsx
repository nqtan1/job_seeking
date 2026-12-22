import { useNavigate } from 'react-router'
import { ConfirmButton } from '@/components/ConfirmButton'
import { useT } from '@/i18n'
import { toast } from '@/lib/toast'
import { useDeleteWork } from './api'
import { DeleteError } from './DeleteError'
import { useWorkText } from './messages'

/** Delete this work from its own page (two clicks), then back to the list. */
export function DeleteWork({ id }: { id: string }) {
  const t = useWorkText()
  const common = useT()
  const navigate = useNavigate()
  const del = useDeleteWork()
  return (
    <>
      <ConfirmButton
        label={common('menu.delete')}
        confirmLabel={common('menu.delete_ask')}
        variant="ghost"
        className="text-destructive hover:text-destructive"
        pending={del.isPending}
        onConfirm={(reset) =>
          del.mutate(id, {
            onSuccess: () => (toast(t('work.deleted')), navigate('/work')),
            onError: reset,
          })
        }
      />
      <DeleteError error={del.error} />
    </>
  )
}
