import { ArrowLeft } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { Link, useNavigate } from 'react-router'
import { ConfirmButton } from '@/components/ConfirmButton'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import { useDeletePage, usePage, useSavingEdit, useWrite } from './api'
import { Counts, Everything, LINK } from './Facts'
import { title, today, type Page } from './lib'
import { useDiaryText } from './messages'
import { OwnWords } from './OwnWords'
import { Story } from './Story'

/** One page of the diary. */
export function Entry({ id }: { id: string }) {
  const t = useDiaryText()
  const page = usePage(id)
  return (
    <div className="space-y-5">
      <Link to="/diary" className={`${LINK} t-ui inline-flex min-h-6 items-center gap-1 lg:hidden`}>
        <ArrowLeft className="size-3.5" aria-hidden />
        {t('diary.back')}
      </Link>
      <ErrorMessage error={page.error} />
      {page.isPending && <ListSkeleton rows={4} />}
      {page.data && <Written page={page.data} />}
    </div>
  )
}

function Written({ page }: { page: Page }) {
  const t = useDiaryText()
  const { locale } = useI18n()
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [])
  const writing = page.status === 'writing'
  return (
    <article aria-labelledby="diary-page" className="space-y-5">
      <header>
        <p className="t-caps text-soft">{t(`diary.period.${page.period}`)}</p>
        <h2 id="diary-page" ref={heading} tabIndex={-1} className="t-display-m outline-none">
          {title(page, locale)}
        </h2>
      </header>
      <Actions page={page} />
      {writing && (
        <div role="status" className="space-y-2">
          <p>{t('diary.writing')}</p>
          <ListSkeleton rows={2} />
        </div>
      )}
      {page.status === 'quiet' && <p className="t-note">{t('diary.quiet')}</p>}
      {page.status === 'failed' && (
        <>
          <p>{t(page.story ? 'diary.failed_again' : 'diary.failed')}</p>
          <ErrorMessage error={{ code: page.error_code }} />
        </>
      )}
      {/* a rewrite that failed leaves the page as it was told */}
      {!writing && page.story && <Story page={page} />}
      <OwnWords key={page.id} id={page.id} initial={page.own_words} />
      {!writing && <Counts counts={page.counts} />}
      <Everything period={page.period} facts={page.facts} leftOut={page.facts_left_out ?? 0} />
      <p className="t-note">{t('diary.copy')}</p>
    </article>
  )
}

function Actions({ page }: { page: Page }) {
  const t = useDiaryText()
  const write = useWrite()
  const remove = useDeletePage()
  const go = useNavigate()
  const { locale } = useI18n()
  const dateTime = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
  const again = () => write.mutate({ period: page.period, on: page.starts_on })
  const label = t(page.status === 'failed' ? 'diary.retry' : 'diary.again')
  const edited = page.edited_summary != null
  const saving = useSavingEdit(page.id)
  const busy = page.status === 'writing' || write.isPending || saving
  // the period goes on: what was done after the page was written is not in it
  const running = page.status !== 'writing' && page.written_at && page.ends_on >= today()
  return (
    <div className="space-y-2">
      {running && (
        <p className="t-note">
          {t('diary.written', { at: dateTime.format(new Date(page.written_at!)) })}
        </p>
      )}
      {edited && <p className="t-note">{t('diary.again_note')}</p>}
      <div className="flex flex-wrap gap-2">
        {edited ? (
          <ConfirmButton
            label={label}
            confirmLabel={t('diary.again_confirm')}
            cancelLabel={t('diary.cancel')}
            disabled={busy}
            onConfirm={(reset) => {
              again()
              reset()
            }}
          />
        ) : (
          <Button size="sm" variant="outline" disabled={busy} onClick={again}>
            {label}
          </Button>
        )}
        <ConfirmButton
          label={t('diary.delete')}
          confirmLabel={t('diary.delete_confirm')}
          cancelLabel={t('diary.cancel')}
          pending={remove.isPending}
          onConfirm={(reset) =>
            remove.mutate(page.id, {
              onSuccess: () => {
                void go('/diary')
                // the page is gone: the list takes the focus
                setTimeout(() => document.getElementById('diary-pages')?.focus(), 0)
              },
              onError: reset,
            })
          }
        />
      </div>
      <ErrorMessage error={write.error ?? remove.error} />
    </div>
  )
}
