import { ExternalLink, X } from 'lucide-react'
import { Link } from 'react-router'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Skeleton } from '@/components/Skeleton'
import { Kicker } from '@/components/type/Kicker'
import { RunAnswer } from '@/features/helpers/RunAnswer'
import { AdText } from '@/features/job-search/AdText'
import { fromJob, metaLine } from '@/features/job-search/offers'
import { useJobs } from '@/features/job-search/api'
import { useFlow } from '@/features/helpers/api'
import { useI18n, useT } from '@/i18n'
import { isLive, useRun } from '@/lib/flowRun'
import { safeLink } from '@/lib/links'
import { cn } from 'cn'
import type { Citation, useMessages } from './api'
import { FilesView } from './Files'
import { useContextMenu } from '@/components/contextMenu'
import { CiteMenu, type CiteTarget } from './CiteMenu'
import { sameCite } from './lib'
import { contextLines, noticeText, stepsFromMeta, stepLabel, type Context } from './activity'
import { PaperCitation } from './PaperCitation'
import { paneMessage, type PaneSet, type PaneState } from './lib'

type Message = NonNullable<ReturnType<typeof useMessages>['data']>[number]

const TAB =
  't-caps border-b-2 pb-1.5 outline-offset-2 focus-visible:outline-2 focus-visible:outline-vermilion'
const LINK =
  't-ui inline-flex items-center gap-1 font-semibold text-vermilion underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-vermilion'

function CitationView({ c }: { c: Citation }) {
  const t = useT()
  if (c.document_id) return <PaperCitation c={c} />
  const link = safeLink(c.uri)
  return (
    <figure className="space-y-2 border-l-2 border-vermilion pl-3">
      <figcaption className="t-ui font-semibold text-ink">{c.title}</figcaption>
      {c.domain && <p className="t-note">{c.domain}</p>}
      {c.quote && (
        <blockquote className="t-body">
          <span className="t-ui block text-soft">{t('coach.cite.found')}</span>
          {c.quote}
        </blockquote>
      )}
      {link && (
        <a href={link} target="_blank" rel="noopener noreferrer" className={LINK}>
          {t('coach.pane.open_page')} <ExternalLink className="size-3.5" aria-hidden />
        </a>
      )}
    </figure>
  )
}

function SourcesView({
  message,
  cite,
  set,
}: {
  message: Message | undefined
  cite: string
  set: PaneSet
}) {
  const t = useT()
  const menu = useContextMenu<CiteTarget>(sameCite)
  const list = message?.meta?.citations ?? []
  if (!list.length) return <p className="t-note">{t('coach.pane.no_sources')}</p>
  const chosen = list[Number(cite)]
  return (
    <div className="space-y-4">
      <ul
        aria-label={t('coach.activity.sources_title')}
        className="divide-y divide-rule border-y border-rule"
      >
        {list.map((c, i) => (
          <li
            key={c.uri}
            {...menu.rowProps({ c, open: () => set({ pane: 'sources', cite: String(i) }) })}
          >
            <button
              type="button"
              aria-current={String(i) === cite || undefined}
              onClick={() => set({ pane: 'sources', cite: String(i) })}
              className={cn(
                'flex min-h-11 w-full flex-col items-start py-2 text-left outline-offset-2 hover:bg-sheet focus-visible:outline-2 focus-visible:outline-vermilion',
                String(i) === cite && 'bg-sheet',
              )}
            >
              <span className="t-ui font-semibold text-ink">
                {i + 1}. {c.title}
              </span>
              {c.domain && <span className="t-note">{c.domain}</span>}
            </button>
          </li>
        ))}
      </ul>
      <CiteMenu menu={menu} />
      {chosen ? (
        <CitationView c={chosen} />
      ) : (
        <p className="t-note">{t('coach.pane.pick_source')}</p>
      )}
    </div>
  )
}

/** "How I got this": what it searched, read and had in context, as a timeline. */
function StepsView({ message }: { message: Message | undefined }) {
  const { t, locale } = useI18n()
  const meta = message?.meta
  if (!meta) return <p className="t-note">{t('coach.pane.no_steps')}</p>
  const steps = stepsFromMeta(meta, t)
  const lines = meta.context ? contextLines(meta.context as Context, t, locale) : []
  const queries = meta.queries ?? []
  const cites = meta.citations ?? []
  const notices = meta.degraded ?? []
  const empty = !steps.length && !lines.length && !queries.length && !cites.length
  if (empty && !notices.length) return <p className="t-note">{t('coach.pane.no_steps')}</p>
  const group = (title: string, items: string[]) =>
    items.length > 0 && (
      <li>
        <Kicker>{title}</Kicker>
        <ul className="mt-1 list-disc space-y-0.5 pl-5">
          {items.map((x, i) => (
            <li key={`${i}-${x}`}>{x}</li>
          ))}
        </ul>
      </li>
    )
  return (
    <ol aria-label={t('coach.pane.how')} className="t-ui space-y-4">
      {group(t('coach.pane.t_context'), lines)}
      {group(
        t('coach.pane.t_steps'),
        steps.map((s) => stepLabel(s, t)),
      )}
      {group(t('coach.pane.t_searched'), queries)}
      {group(
        t('coach.pane.t_read'),
        cites.map((c) => c.title),
      )}
      {group(
        t('coach.pane.t_notices'),
        notices.map((n) => noticeText(n, t)),
      )}
    </ol>
  )
}

function JobView({ id }: { id: string }) {
  const t = useT()
  const jobs = useJobs()
  if (jobs.error) return <ErrorMessage error={jobs.error} />
  if (!jobs.data) return <Skeleton className="h-40 w-full" />
  const job = jobs.data.find((j) => j.id === id)
  if (!job) return <p className="t-note">{t('coach.pane.no_job')}</p>
  const o = fromJob(job)
  return (
    <article className="space-y-3">
      <Kicker>{t('coach.pane.job')}</Kicker>
      <h2 className="t-display-m">{o.title}</h2>
      <p className="t-note">{metaLine(o)}</p>
      {o.adText && <AdText key={id} text={o.adText} />}
      <Link to={`/jobs/${encodeURIComponent(id)}/fit`} className={LINK}>
        {t('coach.pane.open')}
      </Link>
    </article>
  )
}

function RunView({ id }: { id: string }) {
  const t = useT()
  const run = useRun(id)
  const flow = useFlow(run.data?.flow_id)
  if (run.error) return <ErrorMessage error={run.error} />
  if (!run.data) return <Skeleton className="h-40 w-full" />
  return (
    <div className="space-y-3">
      {isLive(run.data.status) ? (
        <p role="status" className="t-note">
          {t('coach.pane.run_live')}
        </p>
      ) : (
        <RunAnswer run={run.data} name={flow.data?.name} />
      )}
      <Link to={`/automations/runs/${encodeURIComponent(id)}`} className={LINK}>
        {t('coach.pane.open')}
      </Link>
    </div>
  )
}

/** Beside the conversation: what the answer points to (its sources, a job, a run) and "How I got
 *  this". What is shown lives in the URL, so a reload or a shared link comes back the same. */
export function ChatPane({
  chat,
  messages,
  state,
  set,
  onClose,
}: {
  chat: string | undefined
  messages: Message[]
  state: PaneState
  set: PaneSet
  onClose: () => void
}) {
  const t = useT()
  const message = paneMessage(messages, state.msg)
  const meta = message?.meta
  const files = messages.flatMap((m) => m.files ?? [])
  // nothing chosen: the last answer's sources, else its steps
  const view =
    state.pane === 'closed' || !state.pane
      ? state.job
        ? 'job'
        : state.run
          ? 'run'
          : meta?.citations?.length
            ? 'sources'
            : meta
              ? 'steps'
              : files.length
                ? 'files'
                : 'sources'
      : state.pane
  const tab = (id: string, label: string) => (
    <button
      type="button"
      aria-pressed={view === id}
      onClick={() => set({ pane: id })}
      className={cn(
        TAB,
        view === id ? 'border-vermilion text-ink' : 'border-transparent text-soft',
      )}
    >
      {label}
    </button>
  )
  return (
    <aside aria-label={t('coach.pane.aria')} className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-rule">
        {tab('sources', t('coach.activity.sources_title'))}
        {tab('steps', t('coach.pane.how'))}
        {(files.length > 0 || view === 'files') && tab('files', t('coach.files.title'))}
        {state.job && tab('job', t('coach.pane.job'))}
        {state.run && tab('run', t('coach.pane.run'))}
        <button
          type="button"
          onClick={onClose}
          className="t-ui mb-1.5 ml-auto inline-flex items-center gap-1 hover:text-vermilion focus-visible:outline-2 focus-visible:outline-vermilion"
        >
          <X className="size-4" aria-hidden /> {t('coach.pane.close')}
        </button>
      </div>
      {view === 'files' && (
        <FilesView chat={chat ?? ''} files={files} chosen={state.file} set={set} />
      )}
      {view === 'steps' && <StepsView message={message} />}
      {view === 'job' && state.job && <JobView id={state.job} />}
      {view === 'run' && state.run && <RunView id={state.run} />}
      {(view === 'sources' || (view === 'job' && !state.job) || (view === 'run' && !state.run)) && (
        <SourcesView message={message} cite={state.cite} set={set} />
      )}
    </aside>
  )
}
