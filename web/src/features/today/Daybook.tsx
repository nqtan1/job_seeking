import { SlidersHorizontal } from 'lucide-react'
import { lazy, Suspense, useState } from 'react'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { Button } from '@/components/ui/button'
import { useSetTodayBlocks } from '@/features/settings/api'
import { useI18n } from '@/i18n'
import { useToday } from '@/lib/inbox'
import { useMe } from '@/lib/me'
import { Agenda } from '@/features/calendar/Agenda'
import { useAgendaView } from '@/features/calendar/useAgendaView'
import { cn } from 'cn'
import { Checklist } from './Checklist'
import { type Column, inColumn, keyOf, STANDARD, type TodayBlock } from './layout'
import { Section } from './Lines'
import { useTodayText } from './messages'
import { Results } from './Results'
import { Todo } from './Todo'
import { RESULT_KEY } from '@/features/landing/lib'

const FlowBlock = lazy(() => import('./FlowBlock').then((m) => ({ default: m.FlowBlock })))
const ArrangeColumn = lazy(() => import('./Arrange').then((m) => ({ default: m.ArrangeColumn })))
const AddBlock = lazy(() => import('./AddBlock').then((m) => ({ default: m.AddBlock })))
const TodayDiary = lazy(() =>
  import('@/features/diary/TodayDiary').then((m) => ({ default: m.TodayDiary })),
)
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

const COLUMN =
  'relative flex min-h-0 min-w-0 flex-col gap-3 max-lg:contents lg:col-span-4 pane:overflow-y-auto'

/** The chat's width, by how many columns stand beside it. */
const CHAT = ['lg:col-span-12', 'lg:col-span-8', 'lg:col-span-4 xl:col-span-5']
/** A week or a month: the column that holds the calendar, across the page. In a `pane` window it is
 *  the top half: the calendar stays, the other blocks of its column scroll beside it. */
const ON_TOP = cn(
  'min-w-0 max-lg:contents lg:order-first lg:col-span-12',
  'lg:flow:flex lg:flow:flex-wrap lg:flow:items-start lg:flow:gap-3 lg:flow:*:max-h-96 lg:flow:*:grow lg:flow:*:basis-80',
  'lg:flow:[&>#calendar]:order-first lg:flow:[&>#calendar]:max-h-none lg:flow:[&>#calendar]:basis-full',
  // the last row takes the calendar's spare height, so the blocks beside it stay together
  'pane:relative pane:grid pane:min-h-0 pane:grid-rows-[repeat(20,max-content)_1fr] pane:gap-x-3 pane:overflow-y-auto pane:[container-type:size]',
  'pane:has-[>:nth-child(2)]:grid-cols-[minmax(0,1fr)_18rem] pane:*:col-start-2 pane:*:mb-3 pane:*:max-h-72',
  'pane:[&>#calendar]:sticky pane:[&>#calendar]:top-0 pane:[&>#calendar]:col-start-1 pane:[&>#calendar]:row-span-full pane:[&>#calendar]:mb-0 pane:[&>#calendar]:h-[100cqh] pane:[&>#calendar]:max-h-none',
)

/** What the person is arranging: nothing is saved before "Done". `add` = the column a block is
 *  being added to. */
type Draft = { blocks: TodayBlock[]; add?: Column }

/** `/` with the Daybook: the date, then the person's blocks in two columns (ADR 0074; as it comes,
 *  the agenda and the person's list left, what needs you, runs and came in right) around the chat with the Assistant. A
 *  week or a month takes the whole width, the blocks go under it. In a `pane` window every view fits
 *  the window: each block scrolls inside, the page does not. */
export function DaybookToday() {
  const { locale } = useI18n()
  const [now] = useState(Date.now) // once per visit: render stays pure
  const me = useMe()
  const save = useSetTodayBlocks()
  const [draft, setDraft] = useState<Draft | null>(null)
  const own = me.data?.today_blocks
  const flowsOn = !!me.data?.helpers_enabled
  const diaryOn = !!me.data?.diary_enabled
  const blocks = draft?.blocks ?? own ?? STANDARD
  const { view } = useAgendaView()
  const wide = !draft && view !== 'day' && blocks.some((b) => b.kind === 'calendar')
  // a week or a month: the column that holds the calendar goes on top, across the page
  const top = wide && blocks.find((b) => b.kind === 'calendar')?.column
  const shown = blocks.filter(
    (b) => (b.kind !== 'flow' || flowsOn) && (b.kind !== 'diary' || diaryOn),
  )
  const beside = (['left', 'right'] as const).filter(
    (c) => c !== top && (draft || inColumn(shown, c).length > 0),
  )
  const date = new Intl.DateTimeFormat(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(now)
  const store = (next: TodayBlock[] | null) =>
    save.mutate(next?.map((b) => ({ ...b, title: b.title?.trim() || null })) ?? null, {
      onSuccess: () => setDraft(null),
    })
  const side = { shown, draft, setDraft, top, now, standard: !own, slim: beside.length === 2 }
  return (
    <div className="flex flex-col gap-4 pane:h-full">
      <Head
        date={date}
        draft={!!draft}
        ready={!me.isPending}
        saving={save.isPending}
        onEdit={() => setDraft({ blocks })}
        onDone={() => store(blocks)}
        onCancel={() => setDraft(null)}
        onReset={() => store(null)}
      />
      <ErrorMessage error={save.error} />
      {demoResult() && (
        <Suspense fallback={null}>
          <SaveDemo />
        </Suspense>
      )}
      <div
        className={cn(
          'grid gap-4 lg:grid-cols-12 lg:gap-6 lg:flow:items-start pane:min-h-112 pane:flex-1',
          wide ? 'pane:grid-rows-2' : 'pane:grid-rows-1',
        )}
      >
        <div
          className={cn(
            'min-h-0 min-w-0 lg:[view-transition-name:today-chat]',
            CHAT[beside.length],
          )}
        >
          <Suspense fallback={<div className="min-h-40" />}>
            <Chat />
          </Suspense>
        </div>
        {/* on a phone the blocks join the page's own column: the right ones first */}
        {me.isPending ? (
          <Waiting />
        ) : (
          <>
            <Side column="right" {...side} />
            <Side column="left" {...side} />
          </>
        )}
      </div>
      {draft?.add && (
        <Suspense fallback={null}>
          <AddBlock
            blocks={blocks}
            column={draft.add}
            flowsOn={flowsOn}
            diaryOn={diaryOn}
            onClose={() => setDraft({ blocks })}
            onAdd={(block, made) => {
              const next = [...blocks, block]
              setDraft({ blocks: next })
              if (made) store(next) // its flow exists already: the page keeps it even without "Done"
            }}
          />
        </Suspense>
      )}
    </div>
  )
}

/** One column of blocks, or the same column being arranged. */
function Side(p: {
  column: Column
  shown: TodayBlock[]
  draft: Draft | null
  setDraft: (d: Draft) => void
  /** The column laid on top, while the calendar shows a week or a month. */
  top: Column | false | undefined
  /** Both columns stand beside the chat: the left one gives it some width. */
  slim: boolean
  now: number
  standard: boolean
}) {
  const { column, draft, setDraft } = p
  const isLeft = column === 'left'
  if (draft)
    return (
      <Suspense fallback={<div className="lg:col-span-4" />}>
        <ArrangeColumn
          column={column}
          blocks={draft.blocks}
          onChange={(blocks) => setDraft({ blocks })}
          onAdd={() => setDraft({ ...draft, add: column })}
          className={cn('lg:col-span-4', isLeft && 'lg:order-first xl:col-span-3')}
        />
      </Suspense>
    )
  const list = inColumn(p.shown, column)
  if (list.length === 0) return null
  return (
    <div
      className={cn(
        p.top === column ? ON_TOP : COLUMN,
        p.top !== column && isLeft && 'lg:order-first',
        isLeft && p.slim && 'xl:col-span-3',
        isLeft ? 'lg:[view-transition-name:today-agenda]' : 'lg:[view-transition-name:today-needs]',
      )}
    >
      <Blocks
        list={list}
        now={p.now}
        standard={p.standard}
        takes={p.shown.some((b) => b.kind === 'checklist')}
      />
    </div>
  )
}

const Waiting = () => (
  <div className="lg:col-span-4">
    <ListSkeleton rows={4} />
  </div>
)

/** The date, and the way in and out of arranging the page. */
function Head(p: {
  date: string
  draft: boolean
  ready: boolean
  saving: boolean
  onEdit: () => void
  onDone: () => void
  onCancel: () => void
  onReset: () => void
}) {
  const t = useTodayText()
  return (
    <header className="flex shrink-0 flex-wrap items-center gap-2">
      <h1 className="t-display-l mr-auto max-md:text-[1.75rem]! first-letter:uppercase">
        {p.date}
      </h1>
      {p.draft ? (
        <>
          <Button variant="ghost" disabled={p.saving} onClick={p.onReset}>
            {t('w.reset')}
          </Button>
          <Button variant="outline" disabled={p.saving} onClick={p.onCancel}>
            {t('w.cancel')}
          </Button>
          <Button disabled={p.saving} onClick={p.onDone}>
            {t('w.done')}
          </Button>
        </>
      ) : (
        <Button variant="ghost" disabled={!p.ready} onClick={p.onEdit}>
          <SlidersHorizontal data-icon="inline-start" />
          <span className="max-md:sr-only">{t('w.customize')}</span>
        </Button>
      )}
    </header>
  )
}

/** The blocks of one column. The built-in ones share one request (`GET /today`). */
function Blocks({
  list,
  now,
  standard,
  takes,
}: {
  list: TodayBlock[]
  now: number
  standard: boolean
  /** The person's list is on the page: lines of other blocks can go in it. */
  takes: boolean
}) {
  const t = useTodayText()
  const brief = useToday()
  const b = brief.data
  const builtIn = list.some((x) => ['needs', 'running', 'results'].includes(x.kind))
  return (
    <>
      {builtIn && brief.error && <ErrorMessage error={brief.error} />}
      {builtIn && brief.isPending && <ListSkeleton rows={4} />}
      {list.map((block) => {
        switch (block.kind) {
          case 'flow':
            return (
              <Suspense key={keyOf(block)} fallback={<ListSkeleton rows={2} />}>
                <FlowBlock block={block} now={now} />
              </Suspense>
            )
          case 'diary':
            return (
              <Suspense key="diary" fallback={<ListSkeleton rows={2} />}>
                <TodayDiary name={block.title} />
              </Suspense>
            )
          case 'calendar':
            return (
              <Agenda
                key="calendar"
                next={b?.calendar ?? []}
                title={block.title}
                className="pane:min-h-48 pane:grow"
              />
            )
          case 'todo':
            return <Todo key="todo" title={block.title} takes={takes} />
          case 'checklist':
            return <Checklist key="checklist" title={block.title} />
          case 'needs':
            return (
              b && (
                <Section
                  key="needs"
                  id="needs"
                  alert
                  title={block.title || t('d.needs')}
                  empty={t('d.needs_none')}
                  items={b.needs_you}
                  now={now}
                  take={takes ? (i) => t('d.review_step', { step: i.title }) : undefined}
                />
              )
            )
          case 'running':
            return (
              b && (
                <Section
                  key="running"
                  id="running"
                  title={block.title || t('d.running')}
                  empty={t('d.running_none')}
                  items={b.running}
                  now={now}
                  action={{ to: '/work', label: t('d.running_go') }}
                />
              )
            )
          case 'results':
            return (
              b && (
                <Results
                  key="results"
                  items={b.results}
                  now={now}
                  title={block.title}
                  className={standard ? 'max-lg:order-last' : undefined}
                />
              )
            )
        }
      })}
    </>
  )
}
