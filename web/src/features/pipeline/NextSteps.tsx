import { FileText, Kanban, MessageSquare, Mic, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link, useNavigate } from 'react-router'
import { ErrorMessage } from '@/components/ErrorMessage'
import type { Job } from '@/features/job-search/api'
import { STATUS_KEY } from '@/features/tracker/constants'
import { useT } from '@/i18n'
import { toast } from '@/lib/toast'
import { cn } from 'cn'
import { useApply, usePipeline } from './api'

const TILE =
  'flex w-full items-center gap-3 rounded-xl bg-muted/50 p-3 text-left hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-60'

/** One next-step tile: a link, or a button when it does something first. */
function Tile(p: {
  icon: LucideIcon
  title: string
  sub: string
  to?: string
  onClick?: () => void
  busy?: boolean
}) {
  const body: ReactNode = (
    <>
      <p.icon className="size-5 shrink-0 text-primary" aria-hidden />
      <span className="min-w-0">
        <span className="block text-sm font-semibold">{p.title}</span>
        <span className="block text-xs text-muted-foreground">{p.sub}</span>
      </span>
    </>
  )
  return p.to ? (
    <Link to={p.to} className={TILE}>
      {body}
    </Link>
  ) : (
    <button type="button" className={TILE} disabled={p.busy} onClick={p.onClick}>
      {body}
    </button>
  )
}

/** The next steps for a saved job, reusing existing pages: letter, tracker (unless the page shows
 *  tracking itself, `track={false}`), interview prep, Assistant. */
export function NextSteps({ job, track: withTrack = true }: { job: Job; track?: boolean }) {
  const t = useT()
  const navigate = useNavigate()
  const pipeline = usePipeline()
  const apply = useApply()
  const letter = pipeline.letters(job.id)[0]
  const app = pipeline.application(job.id)
  const track = (then?: (id: string) => void) =>
    apply.mutate(
      {
        jobId: job.id,
        status: 'to_apply',
        pdfDocumentId: letter?.pdf_document_id,
        source: job.source === 'france_travail' ? 'france_travail' : 'other',
      },
      {
        onSuccess: (a) => (then ? then(a.id) : toast(t('pipeline.added_toast'))),
      },
    )
  return (
    <section aria-label={t('jobs.next_steps')} className="space-y-2">
      <div className={cn('grid gap-2', withTrack ? 'sm:grid-cols-2' : 'sm:grid-cols-3')}>
        <Tile
          icon={FileText}
          title={letter ? t('jobs.act_open_letter') : t('jobs.act_letter')}
          sub={letter ? t('jobs.act_open_letter_sub') : t('jobs.act_letter_sub')}
          to={letter ? `/letters/${letter.id}` : `/letters?job=${job.id}`}
        />
        {!withTrack ? null : app ? (
          <Tile
            icon={Kanban}
            title={t('pipeline.view')}
            sub={t(STATUS_KEY[app.status as keyof typeof STATUS_KEY] ?? 'pipeline.view')}
            to="/tracker"
          />
        ) : (
          <Tile
            icon={Kanban}
            title={t('jobs.act_track')}
            sub={t('jobs.act_track_sub')}
            busy={apply.isPending}
            onClick={() => track()}
          />
        )}
        <Tile
          icon={Mic}
          title={t('jobs.act_prep')}
          sub={t('jobs.act_prep_sub')}
          to={app ? `/tracker/${app.id}/prep` : undefined}
          busy={apply.isPending}
          onClick={() => track((id) => navigate(`/tracker/${id}/prep`))}
        />
        <Tile
          icon={MessageSquare}
          title={t('jobs.act_ask')}
          sub={t('jobs.act_ask_sub')}
          to={`/chat?job=${job.id}`}
        />
      </div>
      <ErrorMessage error={apply.error} />
    </section>
  )
}
