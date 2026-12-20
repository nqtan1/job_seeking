import { NotebookPen } from 'lucide-react'
import { useId, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { EmptyState } from '@/components/EmptyState'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { Kicker } from '@/components/type/Kicker'
import { Rule } from '@/components/type/Rule'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useI18n } from '@/i18n'
import { useCreateWork, useWorks } from './api'
import { useWorkText } from './messages'

/** `/work`: start a work (a title), and every work, newest first. */
export function WorksPage() {
  const t = useWorkText()
  const { lang } = useI18n()
  const id = useId()
  const navigate = useNavigate()
  const works = useWorks()
  const create = useCreateWork()
  const [title, setTitle] = useState('')
  const items = works.data?.items ?? []
  return (
    <div className="space-y-6">
      <header>
        <Kicker>{t('work.title')}</Kicker>
        <h1 className="t-display-l">{t('work.list')}</h1>
        <p className="t-note">{t('work.lead')}</p>
      </header>
      <Rule kind="double" />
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
      {works.error ? (
        <ErrorMessage error={works.error} />
      ) : !works.data ? (
        <ListSkeleton />
      ) : !items.length ? (
        <EmptyState icon={NotebookPen} title={t('work.empty')} description={t('work.empty_hint')} />
      ) : (
        <ul aria-label={t('work.list')} className="divide-y divide-rule border-y border-rule">
          {items.map((w) => (
            <li key={w.id}>
              <Link
                to={`/work/${w.id}`}
                className="flex min-h-11 items-baseline gap-3 py-2 outline-offset-2 hover:bg-sheet focus-visible:outline-2 focus-visible:outline-vermilion"
              >
                <span className="t-body flex-1 text-ink">{w.title}</span>
                <span className="t-caps text-soft">{t(`work.status.${w.status}`)}</span>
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
