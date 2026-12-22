import { lazy, Suspense, useEffect, useId, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { Kicker } from '@/components/type/Kicker'
import { Rule } from '@/components/type/Rule'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useI18n } from '@/i18n'
import { useToday } from '@/lib/inbox'
import { useSearchState } from '@/lib/useSearchState'
import { Agenda } from '@/features/calendar/Agenda'
import { useAgendaView } from '@/features/calendar/useAgendaView'
import { cn } from 'cn'
import { useStartWork } from './api'
import { Section } from './Lines'
import { useTodayText } from './messages'
import { RESULT_KEY } from '@/features/landing/lib'

const TITLE_MAX = 200 // a work's title (WorkIn.title)

// Only a visitor who just signed up after the free try has a result to keep (ADR 0047)
const SaveDemo = lazy(() =>
  import('@/features/landing/SaveDemo').then((m) => ({ default: m.SaveDemo })),
)
const demoResult = () => {
  try {
    return !!sessionStorage.getItem(RESULT_KEY)
  } catch {
    return false
  }
}

/** `/` with the Daybook: the date, the ask box, then what needs you and what runs (right), the
 *  results of the week (middle) and the agenda (left; across the page for a week or a month). */
export function DaybookToday() {
  const t = useTodayText()
  const { locale } = useI18n()
  const [now] = useState(Date.now) // once per visit: render stays pure
  const wide = useAgendaView().view !== 'day'
  const brief = useToday()
  const date = new Intl.DateTimeFormat(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(now)
  const b = brief.data
  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-baseline gap-x-4">
        <Kicker className="order-last ml-auto">{t('d.kicker')}</Kicker>
        <h1 className="t-display-l first-letter:uppercase">{date}</h1>
      </header>
      <Rule kind="double" />
      {demoResult() && (
        <Suspense fallback={null}>
          <SaveDemo />
        </Suspense>
      )}
      <Ask />
      {brief.error ? (
        <ErrorMessage error={brief.error} />
      ) : !b ? (
        <ListSkeleton rows={4} />
      ) : (
        <div className="grid gap-8 lg:grid-cols-12 lg:items-start">
          <div className="flex min-w-0 flex-col gap-6 lg:order-last lg:col-span-4 lg:[view-transition-name:today-needs]">
            <Section
              id="needs"
              alert
              title={t('d.needs')}
              empty={t('d.needs_none')}
              items={b.needs_you}
              now={now}
              action={{ to: '/work', label: t('d.needs_go') }}
            />
            <Section
              id="running"
              title={t('d.running')}
              empty={t('d.running_none')}
              items={b.running}
              now={now}
              action={{ to: '/work', label: t('d.running_go') }}
            />
          </div>
          <div
            className={cn(
              'min-w-0 lg:[view-transition-name:today-results]',
              wide ? 'lg:col-span-8' : 'lg:col-span-4 xl:col-span-5',
            )}
          >
            <Section
              id="results"
              title={t('d.results')}
              empty={t('d.results_none')}
              items={b.results}
              now={now}
              action={{ to: '/automate', label: t('d.results_go') }}
            />
          </div>
          <Agenda
            next={b.calendar}
            className={cn(
              'lg:order-first lg:[view-transition-name:today-agenda]',
              wide ? 'lg:col-span-12' : 'lg:col-span-4 xl:col-span-3',
            )}
          />
        </div>
      )}
    </div>
  )
}

/** The ask box: the question becomes a new work, which opens at once. `?ask=1` (the phone bar's
 *  Ask) puts the cursor in it. */
function Ask() {
  const t = useTodayText()
  const navigate = useNavigate()
  const start = useStartWork()
  const [text, setText] = useState('')
  const id = useId()
  const box = useRef<HTMLInputElement>(null)
  const [s, set] = useSearchState(['ask'] as const)
  useEffect(() => {
    if (!s.ask) return
    box.current?.focus()
    set({ ask: '' })
  }, [s.ask, set])
  return (
    <form
      aria-label={t('d.ask')}
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault()
        const title = text.trim()
        if (title) start.mutate(title, { onSuccess: (w) => navigate(`/work/${w.id}`) })
      }}
    >
      <label htmlFor={id} className="t-caps block text-soft">
        {t('d.ask')}
      </label>
      <div className="flex flex-wrap gap-2">
        <Input
          ref={box}
          id={id}
          value={text}
          maxLength={TITLE_MAX}
          placeholder={t('d.ask_hint')}
          onChange={(e) => setText(e.target.value)}
          className="h-11 min-w-0 flex-[1_1_18rem]"
        />
        <Button type="submit" className="h-11" disabled={!text.trim()} loading={start.isPending}>
          {t('d.ask_send')}
        </Button>
      </div>
      <ErrorMessage error={start.error} />
    </form>
  )
}
