import { RenameForm } from '@/components/RenameForm'
import { useRenameItem } from './api'
import { useLibraryText } from './messages'

/** The title of a paper or a saved page, changed where it is shown. */
export function RenameItem({
  item,
  onDone,
}: {
  item: { id: string; title: string | null }
  onDone: () => void
}) {
  const t = useLibraryText()
  return (
    <RenameForm
      name={item.title ?? ''}
      max={300}
      save={useRenameItem(item.id)}
      onDone={onDone}
      labels={{
        field: t('library.rename_label'),
        save: t('library.rename_save'),
        cancel: t('library.rename_cancel'),
      }}
    />
  )
}
