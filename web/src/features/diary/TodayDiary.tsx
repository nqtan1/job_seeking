import { Link } from 'react-router'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { Block } from '@/features/today/Lines'
import { useI18n } from '@/i18n'
import { useNow, usePages } from './api'
import { Counts, LINK } from './Facts'
import { title } from './lib'
import { useDiaryText } from './messages'

/** Today's optional block (ADR 0074): the latest page's first words, else the week's counts. */
export function TodayDiary({ name }: { name?: string | null }) {
  const t = useDiaryText()
  const { locale } = useI18n()
  const pages = usePages(1)
  const last = pages.data?.pages[0]?.items[0]
  const written = last?.excerpt ? last : undefined
  return (
    <Block
      id="diary"
      title={name || t('diary.title')}
      note={null}
      footer={
        <Link to={written ? `/diary/${written.id}` : '/diary'} className={LINK}>
          {written ? title(written, locale) : t('diary.title')}
        </Link>
      }
    >
      <ErrorMessage error={pages.error} />
      {pages.isPending && <ListSkeleton rows={1} />}
      {written ? (
        <p className="text-[15px] leading-snug break-words">{written.excerpt}</p>
      ) : (
        pages.data && <Week />
      )}
    </Block>
  )
}

function Week() {
  const t = useDiaryText()
  const now = useNow('week')
  return (
    <div className="space-y-2">
      <p className="t-ui text-soft">{t('diary.now.week')}</p>
      <ErrorMessage error={now.error} />
      {now.data && <Counts counts={now.data.counts} />}
    </div>
  )
}
