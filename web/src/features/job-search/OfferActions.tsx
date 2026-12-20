import { FileText, Kanban, MessageSquare, Mic } from 'lucide-react'
import { Link, useNavigate } from 'react-router'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Button, buttonVariants } from '@/components/ui/button'
import { ApplyLink } from '@/features/pipeline/ApplyLink'
import { useApply, usePipeline } from '@/features/pipeline/api'
import { useT } from '@/i18n'
import { toast } from '@/lib/toast'
import type { Job } from './api'
import { DeleteJobButton } from './DeleteJobButton'

/** The actions of a saved offer in one compact row (letter first, then tracker, interview prep,
 *  Assistant, apply on site, delete), always at the top of the detail. */
export function OfferActions({ job, onDeleted }: { job: Job; onDeleted: () => void }) {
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
      { onSuccess: (a) => (then ? then(a.id) : toast(t('pipeline.added_toast'))) },
    )
  const outline = buttonVariants({ variant: 'outline', size: 'sm' })
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Link
          to={letter ? `/letters/${letter.id}` : `/letters?job=${job.id}`}
          className={buttonVariants({ size: 'sm' })}
        >
          <FileText data-icon="inline-start" aria-hidden />
          {letter ? t('jobs.act_open_letter') : t('jobs.act_letter')}
        </Link>
        {app ? (
          <Link to="/tracker" className={outline}>
            <Kanban data-icon="inline-start" aria-hidden />
            {t('pipeline.view')}
          </Link>
        ) : (
          <Button size="sm" variant="outline" disabled={apply.isPending} onClick={() => track()}>
            <Kanban data-icon="inline-start" aria-hidden />
            {t('jobs.act_track')}
          </Button>
        )}
        {app ? (
          <Link to={`/tracker/${app.id}/prep`} className={outline}>
            <Mic data-icon="inline-start" aria-hidden />
            {t('jobs.act_prep')}
          </Link>
        ) : (
          <Button
            size="sm"
            variant="outline"
            disabled={apply.isPending}
            onClick={() => track((id) => navigate(`/tracker/${id}/prep`))}
          >
            <Mic data-icon="inline-start" aria-hidden />
            {t('jobs.act_prep')}
          </Button>
        )}
        <Link to={`/chat?job=${job.id}`} className={outline}>
          <MessageSquare data-icon="inline-start" aria-hidden />
          {t('jobs.act_ask')}
        </Link>
        <ApplyLink jobId={job.id} />
        <div className="ml-auto">
          <DeleteJobButton id={job.id} title={job.data.title} onDeleted={onDeleted} />
        </div>
      </div>
      <ErrorMessage error={apply.error} />
    </div>
  )
}
