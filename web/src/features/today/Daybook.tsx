import { lazy, Suspense, useState } from 'react'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { useI18n } from '@/i18n'
import { useToday } from '@/lib/inbox'
import { Agenda } from '@/features/calendar/Agenda'
import { useAgendaView } from '@/features/calendar/useAgendaView'
import { cn } from 'cn'
import { Checklist } from './Checklist'
import { Section } from './Lines'
import { useTodayText } from './messages'
import { Results } from './Results'
import { Todo } from './Todo'
import { RESULT_KEY } from '@/features/landing/lib'

const Chat = lazy(() => import('./Chat').then((m) => ({ default: m.Chat })))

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

/** Under a week or a month the page scrolls: the chat and the blocks take most of a window then. */
const UNDER = 'pane:h-[calc(100dvh-10rem)]'

/** `/` with the Daybook: the date, then the agenda and the person's checklist (left; across the page for a week or a month), the
 *  chat with the Assistant (middle), and what needs you, what runs and, last, the results (right).
 *  In a `pane` window the day fits the window: each block scrolls inside, the page does not. */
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
    <div className={cn('flex flex-col gap-4', !wide && 'pane:h-full')}>
      <h1 className="t-display-l shrink-0 first-letter:uppercase">{date}</h1>
      {demoResult() && (
        <Suspense fallback={null}>
          <SaveDemo />
        </Suspense>
      )}
      <div
        className={cn(
          'grid gap-4 lg:grid-cols-12 lg:gap-6 lg:flow:items-start',
          !wide && 'pane:min-h-112 pane:flex-1 pane:grid-rows-1',
        )}
      >
        <div
          className={cn(
            'min-h-0 min-w-0 lg:[view-transition-name:today-chat]',
            wide
              ? `lg:col-span-8 ${UNDER}`
              : 'lg:col-span-4 lg:col-start-5 xl:col-span-5 xl:col-start-4',
          )}
        >
          <Suspense fallback={<div className="min-h-40" />}>
            <Chat />
          </Suspense>
        </div>
        {brief.error ? (
          <div className="lg:col-span-4">
            <ErrorMessage error={brief.error} />
          </div>
        ) : !b ? (
          <div className="lg:col-span-4">
            <ListSkeleton rows={4} />
          </div>
        ) : (
          <>
            {/* on a phone the blocks join the page's own column, so the results can come last */}
            <div
              className={cn(
                'relative flex min-h-0 min-w-0 flex-col gap-3 max-lg:contents lg:col-span-4 lg:[view-transition-name:today-needs] pane:overflow-y-auto',
                wide && UNDER,
              )}
            >
              <Section
                id="needs"
                alert
                title={t('d.needs')}
                empty={t('d.needs_none')}
                items={b.needs_you}
                now={now}
                take={(i) => t('d.review_step', { step: i.title })}
              />
              <Todo />
              <Section
                id="running"
                title={t('d.running')}
                empty={t('d.running_none')}
                items={b.running}
                now={now}
                action={{ to: '/work', label: t('d.running_go') }}
              />
              <Results items={b.results} now={now} />
            </div>
            <div
              className={cn(
                'relative flex min-h-0 min-w-0 flex-col gap-3 lg:order-first lg:[view-transition-name:today-agenda]',
                wide ? 'lg:col-span-12' : 'lg:col-span-4 xl:col-span-3',
              )}
            >
              <Agenda next={b.calendar} className={cn(!wide && 'pane:min-h-48 pane:grow')} />
              <Checklist />
            </div>
          </>
        )}
      </div>
    </div>
  )
}
