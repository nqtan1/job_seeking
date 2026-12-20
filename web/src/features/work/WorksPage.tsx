import { NotebookPen } from 'lucide-react'
import { useId, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { EmptyState } from '@/components/EmptyState'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { StatusBadge } from '@/components/StatusBadge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useI18n } from '@/i18n'
import { useCreateWork, useWorks } from './api'
import { useWorkText } from './messages'

const ORDER = { open: 0, done: 1, archived: 2 }

/** `/work`: start a work (a title), and every work, newest first. */
export function WorksPage() {
  const t = useWorkText()
  const { lang } = useI18n()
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
        <div className="min-w-48 flex-1">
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
        <ul aria-label={t('work.list')} className="divide-y divide-rule border-y border-rule">
          {items.map((w) => (
            <li key={w.id}>
              <Link
                to={`/work/${w.id}`}
                className="flex min-h-11 items-baseline gap-3 py-1.5 outline-offset-2 hover:bg-sheet focus-visible:outline-2 focus-visible:outline-vermilion"
              >
                <span className="t-body flex-1 text-ink">{w.title}</span>
                {w.group && <span className="t-ui hidden text-soft sm:inline">{w.group}</span>}
                <StatusBadge tone={w.status === 'open' ? 'info' : 'neutral'}>
                  {t(`work.status.${w.status}`)}
                </StatusBadge>
                <span className="t-ui hidden text-soft sm:inline">
                  {new Date(w.created_at).toLocaleDateString(lang)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
