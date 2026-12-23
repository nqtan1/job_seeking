import { NotebookPen } from 'lucide-react'
import { Link, useNavigate } from 'react-router'
import { EmptyState } from '@/components/EmptyState'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { StatusBadge } from '@/components/StatusBadge'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import { cn } from 'cn'
import { usePages, useWrite } from './api'
import { groupBy, monthOf, title, today, type PageItem } from './lib'
import { useDiaryText } from './messages'

/** The three kinds of page look apart: a month stands out, a day sits inside. */
const LOOK = {
  month: { badge: 'info', row: 'border-l-4 border-l-ink pl-2 font-semibold' },
  week: { badge: 'outline', row: 'border-l-2 border-l-rule pl-2' },
  day: { badge: 'neutral', row: 'ml-4 pl-2' },
} as const

/** The written pages, newest first, under their month. */
export function PageList({ here }: { here?: string }) {
  const t = useDiaryText()
  const { locale } = useI18n()
  const pages = usePages()
  const items = pages.data?.pages.flatMap((p) => p.items) ?? []
  return (
    <section aria-labelledby="diary-pages" className="space-y-3">
      <h2 id="diary-pages" tabIndex={-1} className="t-caps outline-none">
        {t('diary.pages')}
      </h2>
      <ErrorMessage error={pages.error} />
      {pages.isPending && <ListSkeleton />}
      {pages.data && items.length === 0 && <Empty />}
      {groupBy(items, (i) => monthOf(i.starts_on, locale)).map(([month, list]) => (
        <section key={month} className="space-y-1">
          <h3 className="t-ui text-soft first-letter:uppercase">{month}</h3>
          <ul className="space-y-1">
            {list.map((item) => (
              <Item key={item.id} item={item} here={item.id === here} />
            ))}
          </ul>
        </section>
      ))}
      {pages.hasNextPage && (
        <Button
          variant="outline"
          disabled={pages.isFetchingNextPage}
          onClick={() => void pages.fetchNextPage()}
        >
          {t('diary.more')}
        </Button>
      )}
    </section>
  )
}

function Item({ item, here }: { item: PageItem; here: boolean }) {
  const t = useDiaryText()
  const { locale } = useI18n()
  const look = LOOK[item.period]
  return (
    <li className={look.row}>
      <Link
        to={`/diary/${item.id}`}
        aria-current={here ? 'page' : undefined}
        className={cn(
          'block min-h-11 rounded-(--control-radius) px-1 py-1.5 outline-offset-2 hover:bg-sheet focus-visible:outline-2 focus-visible:outline-vermilion',
          here && 'bg-sheet',
        )}
      >
        <span className="flex flex-wrap items-center gap-2">
          <StatusBadge tone={look.badge}>{t(`diary.period.${item.period}`)}</StatusBadge>
          <span>{title(item, locale)}</span>
          {item.status !== 'ready' && (
            <StatusBadge tone={item.status === 'failed' ? 'danger' : 'neutral'}>
              {t(`diary.status.${item.status}`)}
            </StatusBadge>
          )}
        </span>
        {item.excerpt && <span className="t-note line-clamp-2 font-normal">{item.excerpt}</span>}
      </Link>
    </li>
  )
}

function Empty() {
  const t = useDiaryText()
  const write = useWrite()
  const go = useNavigate()
  return (
    <>
      <EmptyState
        compact
        icon={NotebookPen}
        title={t('diary.title')}
        description={t('diary.empty')}
        action={
          <Button
            variant="outline"
            disabled={write.isPending}
            onClick={() =>
              write.mutate(
                { period: 'week', on: today() },
                { onSuccess: (id) => void go(`/diary/${id}`) },
              )
            }
          >
            {t('diary.write_week')}
          </Button>
        }
      />
      <ErrorMessage error={write.error} />
    </>
  )
}
