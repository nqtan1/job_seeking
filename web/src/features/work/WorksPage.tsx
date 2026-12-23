import { NotebookPen } from 'lucide-react'
import { useId, useState } from 'react'
import { useNavigate } from 'react-router'
import { EmptyState } from '@/components/EmptyState'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useCreateWork, useWorks } from './api'
import { useWorkText } from './messages'
import { WorkList } from './WorkList'

const ORDER = { open: 0, done: 1, archived: 2 }

/** `/work`: start a work (a title), and every work, newest first. */
export function WorksPage() {
  const t = useWorkText()
  const id = useId()
  const navigate = useNavigate()
  const works = useWorks()
  const create = useCreateWork()
  const [title, setTitle] = useState('')
  const [filter, setFilter] = useState<'' | 'open' | 'done' | 'archived'>('')
  // the open ones (the ones that may need the person) come first
  const items = (works.data?.items ?? [])
    .filter((w) => !filter || w.status === filter)
    .sort((a, b) => ORDER[a.status] - ORDER[b.status])
  return (
    <div className="space-y-4">
      <h1 className="t-display-m">{t('work.list')}</h1>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          const text = title.trim()
          if (text) create.mutate(text, { onSuccess: (w) => navigate(`/work/${w.id}`) })
        }}
      >
        <div className="min-w-48 flex-1 space-y-1.5">
          <Label htmlFor={id}>{t('work.new_label')}</Label>
          <Input id={id} value={title} required onChange={(e) => setTitle(e.target.value)} />
        </div>
        <Button type="submit" loading={create.isPending}>
          {t('work.create')}
        </Button>
      </form>
      <ErrorMessage error={create.error} />
      <div role="group" aria-label={t('work.filters')} className="flex flex-wrap gap-2">
        {(['', 'open', 'done', 'archived'] as const).map((f) => (
          <Button
            key={f}
            size="sm"
            variant={f === filter ? 'default' : 'outline'}
            aria-pressed={f === filter}
            onClick={() => setFilter(f)}
          >
            {f ? t(`work.status.${f}`) : t('work.all')}
          </Button>
        ))}
      </div>
      {works.error ? (
        <ErrorMessage error={works.error} />
      ) : !works.data ? (
        <ListSkeleton />
      ) : !works.data?.items.length ? (
        <EmptyState icon={NotebookPen} title={t('work.empty')} description={t('work.empty_hint')} />
      ) : (
        <WorkList items={items} />
      )}
    </div>
  )
}
