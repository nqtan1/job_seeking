import { useMutation, useQueryClient } from '@tanstack/react-query'
import { TriangleAlert } from 'lucide-react'
import { useId, useRef, type RefObject } from 'react'
import { Link } from 'react-router'
import { StatusBadge } from '@/components/StatusBadge'
import { Button, buttonVariants } from '@/components/ui/button'
import { catalogs, useI18n, type Key } from '@/i18n'
import { cn } from 'cn'
import { ColorList } from '@/features/calendar/ColorList'
import { useCalendarText } from '@/features/calendar/messages'
import { decideAction, type InboxMeta } from './api'
import { useChiefText } from './chiefText'
import { parsePlan } from './plan'
import { PlanBody } from './PlanCard'
import {
  INBOX_KIND,
  appPath,
  cardsOf,
  saveLiveActions,
  useLiveActions,
  type ActionCardData,
} from './actions'

type T = ReturnType<typeof useI18n>['t']
const has = (key: string) => key in catalogs.en

const TONE = {
  pending: 'neutral',
  done: 'success',
  cancelled: 'neutral',
  expired: 'warning',
  failed: 'danger',
} as const

/** "07:00" or "07:00 AM", as the interface language writes an hour of the day. */
const atHour = (hour: string, locale: string) =>
  new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(
    new Date(2000, 0, 1, Number(hour) || 0),
  )

/** A job hunter's schedule in plain words; the server's defaults when the model left them out. */
function schedule(t: T, locale: string, card: ActionCardData) {
  if (card.tool !== 'set_up_job_hunter') return null
  const time = atHour(card.args.hour ?? '8', locale)
  return t('coach.action.schedule', { time, fit: card.args.min_fit ?? '60' })
}

/** Where a done flow action leads: the run it started, and the flow it set up. */
function doneLinks(card: ActionCardData) {
  const r = card.status === 'done' ? card.result : null
  const runs = ['run_routine', 'manage_flow', 'make_plan']
  const flows = ['set_up_job_hunter', 'make_plan']
  const links: { to: string; key: Key }[] = []
  if (runs.includes(card.tool) && r?.run_id)
    links.push({
      to: `/automations/runs/${encodeURIComponent(r.run_id)}`,
      key: 'coach.action.open_run',
    })
  if (flows.includes(card.tool) && r?.flow_id)
    links.push({
      to: `/automations/${encodeURIComponent(r.flow_id)}`,
      key: 'coach.action.open_flow',
    })
  if (card.tool === 'start_work' && r?.work_id)
    links.push({ to: `/work/${encodeURIComponent(r.work_id)}`, key: 'coach.action.open_work' })
  return links
}

/** What the side pane can show for a done action: the run it started, or the job it is about. */
const shownIn = (card: ActionCardData) => {
  const run = card.result?.run_id
  const job = card.result?.job_id ?? card.args.job_id
  return run ? { run } : job ? { job } : null
}

/** Why a failed or expired action did not run (a known problem code, else a generic line). */
function reason(t: T, card: ActionCardData) {
  if (card.status === 'expired') return t('coach.action.code.expired')
  if (card.status !== 'failed') return null
  const key = `coach.action.code.${card.code}`
  return t((has(key) ? key : 'coach.action.code.generic') as Key)
}

/** One argument as people read it: a time, a score, a tracker status, else the text itself. */
function argValue(t: T, locale: string, name: string, value: string) {
  if (name === 'hour') return atHour(value, locale)
  if (name === 'new_start' || name === 'new_end')
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
      new Date(value),
    )
  if (name === 'min_fit') return `${value}/100`
  if (name === 'status' && has(`tracker.status.${value}`))
    return t(`tracker.status.${value}` as Key)
  return value
}

/** A collapsible list of named values, as plain text. `kind` picks the translated label. */
function Values({
  title,
  kind,
  values,
  open,
}: {
  title: string
  kind: 'arg' | 'out'
  values: [string, string][]
  open?: boolean
}) {
  const { t, locale } = useI18n()
  const color = useCalendarText()
  if (values.length === 0) return null
  const label = (name: string) => {
    const k = name.replace(/^input_/, '') // a flow's own input, as its Start step names it
    if (k !== name) return k.charAt(0).toUpperCase() + k.slice(1).replace(/_/g, ' ')
    const key = `coach.action.${kind}.${k}`
    if (has(key)) return t(key as Key)
    const words = k.replace(/_/g, ' ')
    return words.charAt(0).toUpperCase() + words.slice(1)
  }
  return (
    <details className="text-muted-foreground" open={open}>
      <summary className="cursor-pointer text-xs select-none">{title}</summary>
      <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        {values.map(([k, v]) => (
          <div key={k} className="contents">
            <dt>{label(k)}</dt>
            <dd className="min-w-0 break-words whitespace-pre-wrap text-foreground">
              {k === 'color' ? color(`c.color.${v}` as 'c.color.sage') : argValue(t, locale, k, v)}
            </dd>
          </div>
        ))}
      </dl>
    </details>
  )
}

/** Said elsewhere on the card, or for the program only. */
const HIDDEN: Record<string, string[]> = {
  set_up_job_hunter: ['hour', 'min_fit'],
  make_plan: ['graph'],
  manage_flow: ['name', 'action'],
  start_work: ['title'],
}

/** Every value the action runs with, in full (the summary may be short; the schedule line already
 *  says a job hunter's hour and fit), then what it gave back. Ids are only used for links, and
 *  `status` is a machine code the badge already says. */
function Details({ card, said }: { card: ActionCardData; said: boolean }) {
  const { t } = useI18n()
  const hidden = HIDDEN[card.tool] ?? ['events', 'colors']
  const shown = (values: Record<string, string>, skip: string[]) =>
    Object.entries(values).filter(
      ([k]) => (k.startsWith('input_') || !k.endsWith('_id')) && !skip.includes(k),
    )
  return (
    <>
      {!said && (
        <Values
          title={t('coach.action.details')}
          kind="arg"
          values={shown(card.args, hidden)}
          open={
            ['make_plan', 'start_work'].includes(card.tool) ||
            Object.keys(card.args).some((k) => k.startsWith('input_'))
          }
        />
      )}
      {card.status === 'done' && (
        <Values
          title={t('coach.action.result')}
          kind="out"
          values={shown(card.result ?? {}, ['status'])}
          open
        />
      )}
    </>
  )
}

type Decision = 'confirm' | 'cancel'

/** Confirm or cancel, then show what the server now has. */
function useDecide(
  card: ActionCardData,
  box: RefObject<HTMLElement | null>,
  conversationId: string | undefined,
  messageId: string | undefined,
) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (decision: Decision) => decideAction(conversationId!, card.action_id, decision),
    onSuccess: async (next) => {
      box.current?.focus() // the buttons leave with the decision
      if (messageId) saveLiveActions(qc, conversationId!, messageId, [{ ...card, ...next }])
      // a confirmed action adds a short "Done: …" reply on the server
      await qc.invalidateQueries({ queryKey: ['messages', conversationId] })
      if (card.tool.startsWith('calendar_')) {
        void qc.invalidateQueries({ queryKey: ['calendar'] }) // the agenda beside the chat
        void qc.invalidateQueries({ queryKey: ['today'] })
      }
      if (card.tool === 'start_work') void qc.invalidateQueries({ queryKey: ['works'] })
      if (card.tool === 'make_plan' || card.tool === 'manage_flow')
        for (const key of ['helper-flows', 'helper-schedules', 'helper-runs', 'today'])
          void qc.invalidateQueries({ queryKey: [key] })
    },
    onError: () =>
      messageId &&
      saveLiveActions(qc, conversationId!, messageId, [{ ...card, status: 'failed', code: null }]),
  })
}

/** The buttons of a waiting card; a plan says how to change it. */
function Decide({
  card,
  ready,
  running,
  decide,
}: {
  card: ActionCardData
  ready: boolean
  running: boolean
  decide: (d: Decision) => void
}) {
  const { t } = useI18n()
  const text = useChiefText()
  const plan = card.tool === 'make_plan'
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" loading={running} disabled={!ready} onClick={() => decide('confirm')}>
          {plan ? text(card.args.flow_id ? 'plan.apply' : 'plan.start') : t('coach.action.confirm')}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={running || !ready}
          onClick={() => decide('cancel')}
        >
          {t('coach.action.cancel')}
        </Button>
      </div>
      {plan && <p className="text-muted-foreground">{text('plan.edit')}</p>}
    </>
  )
}

function Saved() {
  return <p>{useChiefText()('plan.saved')}</p>
}

/** One suggested action: what it will do, a warning when outside content suggested it, and the
 *  one primary button. `conversationId` is absent while the first reply still streams. */
export function ActionCard({
  card,
  conversationId,
  messageId,
  onShow,
}: {
  card: ActionCardData
  conversationId?: string
  messageId?: string
  onShow?: (what: { run?: string; job?: string }) => void
}) {
  const { t, locale } = useI18n()
  const id = useId()
  const box = useRef<HTMLElement>(null)
  const plan = card.tool === 'make_plan' ? parsePlan(card.args) : null
  const decide = useDecide(card, box, conversationId, messageId)
  const running = decide.isPending
  const ready = !!conversationId && !!messageId
  const why = reason(t, card)
  const when = schedule(t, locale, card)
  const links = doneLinks(card)
  const saved =
    card.tool === 'make_plan' &&
    card.status === 'done' &&
    !card.result?.run_id &&
    card.result?.flow_id
  const show = card.status === 'done' && onShow ? shownIn(card) : null
  return (
    <section
      ref={box}
      tabIndex={-1}
      aria-labelledby={`${id}-kind ${id}-summary`}
      className="max-w-[85%] space-y-2 rounded-xl border bg-card p-3 text-sm shadow-xs"
    >
      <div className="flex items-start gap-2">
        <span id={`${id}-kind`} className="sr-only">
          {t('coach.action.label')}
        </span>
        <p id={`${id}-summary`} className="min-w-0 flex-1 font-medium break-words">
          {card.summary}
        </p>
        <span role="status">
          <StatusBadge tone={TONE[card.status]}>
            {t(`coach.action.status.${card.status}`)}
          </StatusBadge>
        </span>
      </div>
      {card.untrusted && (
        <p role="note" className="flex gap-2 rounded-lg bg-warning/10 p-2 text-warning">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {t('coach.action.untrusted')}
        </p>
      )}
      {when && <p className="text-muted-foreground">{when}</p>}
      {card.args.events && <ColorList events={card.args.events} />}
      {plan && <PlanBody args={card.args} plan={plan} summary={card.summary} />}
      <Details card={card} said={!!plan} />
      {why && <p className="text-muted-foreground">{why}</p>}
      {card.status === 'pending' && (
        <Decide card={card} ready={ready} running={running} decide={decide.mutate} />
      )}
      {saved && <Saved />}
      {show && (
        <Button size="sm" variant="outline" onClick={() => onShow?.(show)}>
          {t('coach.action.show_here')}
        </Button>
      )}
      {links.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {links.map((link) => (
            <Link
              key={link.to}
              to={link.to}
              className={buttonVariants({ variant: 'outline', size: 'sm' })}
            >
              {t(link.key)}
            </Link>
          ))}
        </div>
      )}
    </section>
  )
}

/** The cards of one assistant message: stored ones, with this session's live state while the stored
 *  card still waits (it may be decided elsewhere, on Telegram). */
export function ActionCards({
  conversationId,
  message,
  onShow,
}: {
  conversationId: string | undefined
  message: { id: string } & Parameters<typeof cardsOf>[0]
  onShow?: (what: { run?: string; job?: string }) => void
}) {
  const live = useLiveActions(conversationId)
  const byId = new Map(cardsOf(message).map((c) => [c.action_id, c]))
  for (const c of live[message.id] ?? [])
    if ((byId.get(c.action_id)?.status ?? 'pending') === 'pending') byId.set(c.action_id, c)
  return [...byId.values()].map((c) => (
    <ActionCard
      key={c.action_id}
      card={c}
      conversationId={conversationId}
      messageId={message.id}
      onShow={onShow}
    />
  ))
}

/** Something the app posted to the Assistant chat (a run finished, a reminder): a compact row,
 *  not a reply. The text is server-built; shown as plain text. */
export function InboxRow({ inbox, text }: { inbox: InboxMeta; text: string }) {
  const { t } = useI18n()
  const kind = INBOX_KIND[inbox.kind] ?? INBOX_KIND.reminder // a kind this build does not know
  const link = appPath(inbox.link)
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
      <kind.icon className={cn('size-4', kind.color)} aria-hidden />
      {inbox.kind === 'report' ? (
        // real content, shown whole: the flow's name, then the report's lines
        <div className="min-w-0 flex-1 break-words">
          <p className="font-medium">{text.split('\n')[0]}</p>
          <p className="whitespace-pre-wrap">{text.split('\n').slice(1).join('\n').trim()}</p>
        </div>
      ) : (
        <p className="min-w-0 flex-1 break-words">{text}</p>
      )}
      {link && (
        <Link to={link} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
          {t('coach.inbox.open')}
        </Link>
      )}
    </div>
  )
}
