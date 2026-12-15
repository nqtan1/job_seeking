import {
  ArrowRight,
  Bell,
  Bookmark,
  CalendarCheck,
  Check,
  ClipboardCheck,
  FileUp,
  Send,
  SendHorizontal,
  X,
} from 'lucide-react'
import { lazy, Suspense, useId, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Page } from '@/components/Page'
import { Panel, Stat } from '@/components/Panel'
import { ListSkeleton } from '@/components/Skeleton'
import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { MAX_MESSAGE } from '@/features/coach/link'
import { RESULT_KEY } from '@/features/landing/lib'
import { useMe } from '@/features/settings/api'
import { registerMessages, useI18n, useT } from '@/i18n'
import { results } from '@/i18n/messages/results'
import { relTime } from '@/lib/time'
import { PANEL_SOFT } from '@/lib/ui'
import { cn } from 'cn'
import { Inbox, LatestResults, Recent, RunningNow } from './Panels'
import { useInbox, useToday, useWaitingReviews } from './steps'

registerMessages(results) // Latest results names its kinds; with this lazy chunk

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

/** Reminders closed today stay closed until tomorrow (this device only). */
const DAY = new Date().toDateString()
function readClosed(): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem('home-closed') ?? '{}')
    return saved.day === DAY ? saved.keys : []
  } catch {
    return []
  }
}

type Today = ReturnType<typeof useToday>
const greeting = (hour: number) =>
  hour < 12 ? 'today.greet.morning' : hour < 18 ? 'today.greet.afternoon' : 'today.greet.evening'

/** Home is the assistant (ADR 0048): ask it, what needs you, what it did (inbox), where you stand;
 *  on the side what runs now and the newest results. Every row opens the page that does the work. */
export function TodayPage() {
  const { t, locale } = useI18n()
  const me = useMe().data
  const today = useToday()
  const inbox = useInbox()
  const [now] = useState(Date.now) // once per visit: render stays pure
  const [closed, setClosed] = useState(readClosed)
  const close = (key: string) => {
    const keys = [...closed, key]
    setClosed(keys)
    try {
      localStorage.setItem('home-closed', JSON.stringify({ day: DAY, keys }))
    } catch {
      /* closed for this visit only */
    }
  }
  const open = today.reminders.filter((r) => !closed.includes(r.key))
  const reviews = useWaitingReviews(!!me?.helpers_enabled).data ?? []
  const hello = t(greeting(new Date(now).getHours()))
  const date = new Intl.DateTimeFormat(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(now)

  return (
    <Page title={today.name ? `${hello}, ${today.name}` : hello} description={date}>
      {demoResult() && (
        <Suspense fallback={null}>
          <SaveDemo />
        </Suspense>
      )}
      {today.loading ? (
        <ListSkeleton rows={4} />
      ) : (
        <>
          {today.profileError ? (
            <ErrorMessage error={today.profileError} />
          ) : today.profile ? (
            <>
              <Ask />
              <Stats stats={today.stats} />
            </>
          ) : (
            <FirstRun research={!!me?.helpers_enabled} />
          )}
          <div className="flex flex-wrap items-start gap-6">
            <div className="flex min-w-0 flex-[999_1_34rem] flex-col gap-6">
              {/* A new user's next step is the hero above; here only reminders. */}
              {(today.profile || open.length > 0 || reviews.length > 0) && (
                <NeedsYou
                  reviews={reviews}
                  now={now}
                  open={open}
                  close={close}
                  todo={today.profile ? today.todo : undefined}
                  steps={today.steps}
                />
              )}
              <Inbox inbox={inbox} now={now} studio={!!me?.helpers_enabled} />
              <Recent recent={today.recent} now={now} />
            </div>
            {(me?.helpers_enabled || me?.results_enabled) && (
              <aside className="flex min-w-0 flex-[1_1_18rem] flex-col gap-6">
                {me.helpers_enabled && <RunningNow />}
                {me.results_enabled && <LatestResults now={now} />}
              </aside>
            )}
          </div>
        </>
      )}
    </Page>
  )
}

/** The hero: a question for the Assistant opens a new chat with it, sent at once. */
function Ask() {
  const t = useT()
  const navigate = useNavigate()
  const [text, setText] = useState('')
  const id = useId()
  return (
    <form
      aria-label={t('today.ask')}
      className={cn(PANEL_SOFT, 'space-y-3 shadow-panel')}
      onSubmit={(e) => {
        e.preventDefault()
        if (text.trim()) navigate(`/chat?ask=${encodeURIComponent(text.trim())}`)
      }}
    >
      <label htmlFor={id} className="block text-lg font-semibold tracking-tight">
        {t('today.ask')}
      </label>
      <div className="flex flex-wrap gap-2">
        <Input
          id={id}
          value={text}
          maxLength={MAX_MESSAGE}
          aria-describedby={`${id}-hint`}
          placeholder={t('today.ask_hint')}
          onChange={(e) => setText(e.target.value)}
          className="h-11 min-w-0 flex-[1_1_20rem]"
        />
        <Button type="submit" className="h-11" disabled={!text.trim()}>
          <SendHorizontal data-icon="inline-start" />
          {t('today.ask_send')}
        </Button>
      </div>
      <p id={`${id}-hint`} className="text-xs text-muted-foreground">
        {t('today.ask_more')}
      </p>
    </form>
  )
}

const STAT_ICONS = [Bookmark, Send, CalendarCheck]

function Stats({ stats }: { stats: Today['stats'] }) {
  const t = useT()
  return (
    <ul className="grid grid-cols-3 gap-3 sm:gap-4">
      {stats.map((s, i) => (
        <li key={s.label}>
          <Stat value={s.value} label={t(s.label)} icon={STAT_ICONS[i]} to={s.to} />
        </li>
      ))}
    </ul>
  )
}

/** No profile yet: one clear first step instead of three zero counters. */
function FirstRun({ research }: { research: boolean }) {
  const t = useT()
  return (
    <section
      aria-labelledby="first-run"
      className={cn(PANEL_SOFT, 'flex flex-col items-start gap-4 shadow-panel sm:p-8')}
    >
      <span className="grid size-11 place-items-center rounded-xl bg-accent text-primary">
        <FileUp className="size-5" aria-hidden />
      </span>
      <div className="space-y-1">
        <h2 id="first-run" className="text-xl font-semibold tracking-tight sm:text-2xl">
          {t('today.first.title')}
        </h2>
        <p className="max-w-xl text-sm text-muted-foreground sm:text-base">
          {t('today.first.desc')}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Link to="/profile" className={buttonVariants({ size: 'lg' })}>
          {t('pipeline.step.cv')} <ArrowRight />
        </Link>
        {research && (
          <Link to="/automations" className={buttonVariants({ size: 'lg', variant: 'outline' })}>
            {t('today.research')}
          </Link>
        )}
      </div>
    </section>
  )
}

type Reviews = NonNullable<ReturnType<typeof useWaitingReviews>['data']>

/** Runs waiting for a decision: they cannot be closed, only decided. */
function WaitingReviews({ reviews, now }: { reviews: Reviews; now: number }) {
  const { t, locale } = useI18n()
  if (reviews.length === 0) return null
  return (
    <ul className="space-y-2">
      {reviews.map((r) => (
        <li
          key={r.id}
          className="flex flex-wrap items-center gap-3 rounded-xl bg-primary/5 p-3 pl-4"
        >
          <ClipboardCheck className="size-4 shrink-0 text-primary" aria-hidden />
          <span id={`rv-${r.id}`} className="min-w-0 flex-1 basis-40 break-words">
            <span className="block font-medium">{r.flow_name}</span>
            <span className="block text-xs text-muted-foreground">
              {t('today.review', { time: relTime(r.created_at, locale, now) })}
            </span>
          </span>
          <Link
            to={`/automations/runs/${r.id}`}
            aria-describedby={`rv-${r.id}`}
            className={buttonVariants({ size: 'sm' })}
          >
            {t('today.review_open')}
          </Link>
        </li>
      ))}
    </ul>
  )
}

/** Waiting reviews, the next onboarding step and today's reminders, each with its action; a
 *  reminder can be closed. */
function NeedsYou(props: {
  reviews: Reviews
  now: number
  open: Today['reminders']
  close: (key: string) => void
  todo: Today['todo']
  steps: Today['steps']
}) {
  const t = useT()
  const { open, close, todo, steps } = props
  return (
    <Panel title={t('today.reminders')}>
      <WaitingReviews reviews={props.reviews} now={props.now} />
      {todo && <NextStep todo={todo} steps={steps} />}
      {open.length > 0 && (
        <ul className="space-y-2">
          {open.map((r) => (
            <li
              key={r.key}
              className="flex flex-wrap items-center gap-3 rounded-xl bg-primary/5 p-3 pl-4"
            >
              <Bell className="size-4 shrink-0 text-primary" aria-hidden />
              <span id={`r-${r.key}`} className="min-w-0 flex-1 font-medium">
                {t(r.label, { count: r.count })}
              </span>
              <Link
                to={r.to}
                aria-describedby={`r-${r.key}`}
                className={buttonVariants({ size: 'sm' })}
              >
                {t('today.open')}
              </Link>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={t('today.close')}
                onClick={() => close(r.key)}
              >
                <X />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {!todo && open.length === 0 && props.reviews.length === 0 && (
        <p className="flex items-center gap-2 px-2 py-3 text-sm text-muted-foreground">
          <Check className="size-4 text-success" aria-hidden /> {t('today.clear')}
        </p>
      )}
    </Panel>
  )
}

function NextStep({ todo, steps }: { todo: NonNullable<Today['todo']>; steps: Today['steps'] }) {
  const t = useT()
  const done = steps.filter((s) => s.done).length
  return (
    <section aria-label={t('today.next')} className="space-y-3 rounded-xl bg-muted/50 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm text-muted-foreground">
            {t('today.next')} · {done}/{steps.length}
          </p>
          <p className="text-lg font-semibold tracking-tight">{t(todo.label)}</p>
        </div>
        <Link to={todo.to} className={buttonVariants()}>
          {t('today.go')} <ArrowRight />
        </Link>
      </div>
      <ol className="flex gap-1.5" aria-hidden>
        {steps.map((s) => (
          <li
            key={s.label}
            className={cn('h-1.5 flex-1 rounded-full', s.done ? 'bg-primary' : 'bg-muted')}
          />
        ))}
      </ol>
    </section>
  )
}
