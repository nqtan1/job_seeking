import {
  ArrowRight,
  FileText,
  FolderOpen,
  Inbox as InboxIcon,
  MessageSquare,
  Play,
  ScanSearch,
} from 'lucide-react'
import { Link } from 'react-router'
import { EmptyState } from '@/components/EmptyState'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Panel } from '@/components/Panel'
import { ProgressBar } from '@/components/ProgressBar'
import { ListSkeleton } from '@/components/Skeleton'
import { buttonVariants } from '@/components/ui/button'
import { INBOX_KIND, appPath } from '@/features/coach/actions'
import { useResults } from '@/features/results/api'
import { KindIcon } from '@/features/results/ResultPreview'
import { useI18n, useT } from '@/i18n'
import { relTime, when } from '@/lib/time'
import { cn } from 'cn'
import { type useInbox, type useToday, useRunningNow } from './steps'

const KIND = { chat: MessageSquare, letter: FileText, review: ScanSearch }
const ROW = '-mx-2 flex items-center gap-3 rounded-lg px-2 py-2.5 text-sm hover:bg-muted'
const MORE = 'text-sm font-medium text-primary hover:underline'

/** An empty panel's "start here" link: a quiet button, so the panel keeps one primary at most. */
const Cta = ({ to, children }: { to: string; children: string }) => (
  <Link to={to} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
    {children}
  </Link>
)

/** A row's time, the same short style everywhere on Home ("3 hr. ago"), the full date on hover. */
function Ago({ iso, now }: { iso: string; now: number }) {
  const { locale } = useI18n()
  return (
    <time
      dateTime={iso}
      title={when(iso, locale)}
      className="shrink-0 text-xs text-muted-foreground"
    >
      {relTime(iso, locale, now, true)}
    </time>
  )
}

/** The latest messages of the Assistant conversation: what ran or failed. */
export function Inbox(props: { inbox: ReturnType<typeof useInbox>; now: number; studio: boolean }) {
  const t = useT()
  const { inbox, now } = props
  const all = inbox.id && `/chat/${inbox.id}`
  return (
    <Panel
      title={t('today.inbox')}
      more={
        all &&
        inbox.items.length > 0 && (
          <Link to={all} className={MORE}>
            {t('today.see_all')}
          </Link>
        )
      }
    >
      {!all || inbox.items.length === 0 ? (
        <EmptyState
          compact
          icon={InboxIcon}
          title={t('today.inbox_none')}
          description={t('today.inbox_empty')}
          action={props.studio && <Cta to="/studio">{t('today.open_studio')}</Cta>}
        />
      ) : (
        <ul>
          {inbox.items.map((m) => {
            const kind = INBOX_KIND[m.kind] ?? INBOX_KIND.reminder
            return (
              <li key={m.id}>
                <Link to={appPath(m.link) ?? all} className={ROW}>
                  <kind.icon className={cn('size-4 shrink-0', kind.color)} aria-hidden />
                  <span className="line-clamp-2 min-w-0 flex-1">{m.text}</span>
                  <Ago iso={m.at} now={now} />
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </Panel>
  )
}

/** What the user touched last: chats, letters, CV reviews. */
export function Recent({
  recent,
  now,
}: {
  recent: ReturnType<typeof useToday>['recent']
  now: number
}) {
  const t = useT()
  if (recent.length === 0) return null
  return (
    <Panel title={t('today.recent')}>
      <ul>
        {recent.map((it) => {
          const Icon = KIND[it.kind]
          return (
            <li key={it.key}>
              <Link to={it.to} className={ROW}>
                <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1 truncate">
                  {it.text || t(`today.kind.${it.kind}`)}
                </span>
                <Ago iso={it.at} now={now} />
              </Link>
            </li>
          )
        })}
      </ul>
    </Panel>
  )
}

/** Live runs, each opening its Live view (shares the sidebar's polled query). */
export function RunningNow() {
  const t = useT()
  const runs = useRunningNow()
  return (
    <Panel
      title={t('nav.running_now')}
      more={
        <Link to="/activity" className={MORE}>
          {t('nav.activity')}
        </Link>
      }
    >
      {runs.isPending ? (
        <ListSkeleton rows={1} />
      ) : runs.error ? (
        <ErrorMessage error={runs.error} />
      ) : runs.data.length === 0 ? (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">{t('today.running_empty')}</p>
          <Link to="/studio" className={cn(MORE, 'inline-flex items-center gap-1')}>
            {t('today.open_studio')} <ArrowRight className="size-4" aria-hidden />
          </Link>
        </div>
      ) : (
        <ul className="space-y-1">
          {runs.data.map((r) => (
            <li key={r.id}>
              <Link
                to={`/automations/runs/${r.id}`}
                aria-label={t('today.live', { name: r.flow_name })}
                className={cn(ROW, 'flex-col items-stretch gap-1.5')}
              >
                <span className="flex items-center gap-2 font-medium">
                  <Play className="size-3.5 shrink-0 text-primary" aria-hidden />
                  <span className="truncate">{r.flow_name}</span>
                </span>
                <ProgressBar
                  label={t('nav.run_progress', { name: r.flow_name })}
                  value={r.total_steps ? (100 * r.done_steps) / r.total_steps : undefined}
                />
                {r.current_step && (
                  <span className="truncate text-xs text-muted-foreground">{r.current_step}</span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}

/** The 3 newest results (same query as Results › All, so the cache is shared). */
export function LatestResults({ now }: { now: number }) {
  const t = useT()
  const res = useResults({ kind: 'all' }, '')
  const items = (res.data?.pages.flat() ?? [])
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, 3)
  return (
    <Panel
      title={t('today.results')}
      more={
        <Link to="/results" className={MORE}>
          {t('today.see_all')}
        </Link>
      }
    >
      {res.isPending ? (
        <ListSkeleton rows={2} />
      ) : res.error ? (
        <ErrorMessage error={res.error} />
      ) : items.length === 0 ? (
        <EmptyState
          compact
          icon={FolderOpen}
          title={t('today.results_none')}
          description={t('today.results_empty')}
          action={<Cta to="/tools">{t('nav.search')}</Cta>}
        />
      ) : (
        <ul>
          {items.map((i) => (
            <li key={`${i.kind}-${i.id}`}>
              <Link to={i.link ?? '/results'} className={cn(ROW, 'text-foreground')}>
                <span className="text-muted-foreground">
                  <KindIcon kind={i.kind} />
                </span>
                <span className="min-w-0 flex-1 truncate">{i.title || '—'}</span>
                <Ago iso={i.created_at} now={now} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}
