import { ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { useI18n } from '@/i18n'
import { PANEL, SUMMARY } from '@/lib/ui'
import { cn } from 'cn'
import { findPage, useNow, useWrite } from './api'
import { Counts, Everything } from './Facts'
import { PERIODS, title, today, type Period } from './lib'
import { useDiaryText } from './messages'

/** The current period, read live with no AI, and the way to write it (or an earlier one). */
export function Now() {
  const t = useDiaryText()
  const { locale } = useI18n()
  const [period, setPeriod] = useState<Period>('week')
  const now = useNow(period)
  const write = useWrite()
  const go = useNavigate()
  const d = now.data
  return (
    <section aria-labelledby="diary-now" className={cn(PANEL, 'space-y-3 p-4')}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="diary-now" className="t-caps flex-[1_1_12rem]">
          {t(`diary.now.${period}`)}
        </h2>
        <div role="group" aria-label={t('diary.period')} className="flex gap-1">
          {PERIODS.map((p) => (
            <Button
              key={p}
              size="sm"
              variant={p === period ? 'outline' : 'ghost'}
              aria-pressed={p === period}
              onClick={() => setPeriod(p)}
            >
              {t(`diary.period.${p}`)}
            </Button>
          ))}
        </div>
      </div>
      <ErrorMessage error={now.error} />
      {now.isPending && <ListSkeleton rows={1} />}
      {d && (
        <>
          <p className="t-note">{title(d, locale)}</p>
          <Counts counts={d.counts} />
          <Everything period={d.period} facts={d.facts} leftOut={d.facts_left_out ?? 0} />
          {d.page_id ? (
            <Link to={`/diary/${d.page_id}`} className={buttonVariants({ variant: 'outline' })}>
              {t('diary.open_page')}
            </Link>
          ) : (
            <Button
              disabled={write.isPending}
              onClick={() =>
                write.mutate(
                  { period, on: today() },
                  { onSuccess: (id) => void go(`/diary/${id}`) },
                )
              }
            >
              {t('diary.write')}
            </Button>
          )}
        </>
      )}
      <ErrorMessage error={write.error} />
      <Earlier />
    </section>
  )
}

function Earlier() {
  const t = useDiaryText()
  const write = useWrite()
  const go = useNavigate()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const submit = async (form: FormData) => {
    const period = form.get('period') as Period
    const on = String(form.get('on'))
    setBusy(true)
    setError(null)
    try {
      const id = (await findPage(period, on)) ?? (await write.mutateAsync({ period, on }))
      void go(`/diary/${id}`)
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <details className="group">
      <summary className={SUMMARY}>
        <ChevronRight
          className="size-4 shrink-0 transition-transform group-open:rotate-90"
          aria-hidden
        />
        {t('diary.past')}
      </summary>
      <form
        className="flex flex-wrap items-end gap-2 pt-2"
        onSubmit={(e) => {
          e.preventDefault()
          void submit(new FormData(e.currentTarget))
        }}
      >
        <NativeSelect name="period" defaultValue="week" aria-label={t('diary.period')}>
          {PERIODS.map((p) => (
            <NativeSelectOption key={p} value={p}>
              {t(`diary.period.${p}`)}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <label className="t-ui flex flex-col gap-1">
          {t('diary.past_day')}
          <Input type="date" name="on" required max={today()} className="w-auto" />
        </label>
        <Button type="submit" variant="outline" disabled={busy}>
          {t('diary.past_go')}
        </Button>
      </form>
      <ErrorMessage error={error} />
    </details>
  )
}
