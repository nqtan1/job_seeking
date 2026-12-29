import { CalendarClock } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link, useParams } from 'react-router'
import { ErrorMessage } from '@/components/ErrorMessage'
import { FitRing } from '@/components/FitRing'
import { Page } from '@/components/Page'
import { FileButton } from '@/components/PrivateFile'
import { ListSkeleton } from '@/components/Skeleton'
import { StatusBadge } from '@/components/StatusBadge'
import { StepProgress } from '@/components/StepProgress'
import { Button, buttonVariants } from '@/components/ui/button'
import { askCoachUrl } from '@/features/coach/link'
import { useJob, useLatestFit } from '@/features/fit/api'
import { Points } from '@/features/fit/Points'
import { useI18n, useT } from '@/i18n'
import { PANEL } from '@/lib/ui'
import { cn } from 'cn'
import { type Application, useApplicationDocuments, useApplications, useInterviewPrep } from './api'
import { practicePrompt } from './attention'
import { STATUS_KEY, TONE } from './constants'

const Bullets = ({ items }: { items: string[] }) => (
  <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
    {items.map((i) => (
      <li key={i}>{i}</li>
    ))}
  </ul>
)

const CARD = cn(PANEL, 'space-y-2')

const Section = (p: { title: string; className?: string; children: ReactNode }) => (
  <section className={cn(CARD, p.className)}>
    <h3 className="font-semibold">{p.title}</h3>
    {p.children}
  </section>
)

function JobSections({ jobId }: { jobId: string }) {
  const t = useT()
  const job = useJob(jobId)
  const fit = useLatestFit(jobId)
  const d = job.data?.data
  return (
    <>
      {d && d.missions.length > 0 && (
        <Section title={t('tracker.prep.role')}>
          <Bullets items={d.missions} />
        </Section>
      )}
      {fit.data && (
        <>
          <Points
            title={t('tracker.prep.strengths')}
            items={fit.data.data.strengths}
            tone="success"
          />
          <Points
            title={t('tracker.prep.gaps')}
            items={[...fit.data.data.gaps, ...fit.data.data.key_missing_requirements]}
            tone="warning"
          />
          {fit.data.data.constructive_feedback && (
            <Section title={t('tracker.prep.strong')}>
              <p className="text-sm text-muted-foreground">{fit.data.data.constructive_feedback}</p>
            </Section>
          )}
        </>
      )}
    </>
  )
}

function Questions({ id }: { id: string }) {
  const t = useT()
  const prep = useInterviewPrep(id)
  return (
    <Section title={t('tracker.prep.questions')} className="md:col-span-2">
      {!prep.data && (
        <>
          <p className="text-sm text-muted-foreground">{t('tracker.prep.questions_intro')}</p>
          <Button size="sm" disabled={prep.isPending} onClick={() => prep.mutate()}>
            {prep.isPending ? t('tracker.prep.preparing') : t('tracker.prep.prepare')}
          </Button>
        </>
      )}
      {prep.isPending && <StepProgress steps={[t('tracker.prep.reading')]} />}
      {prep.isError && <ErrorMessage error={prep.error} />}
      <ol className="space-y-3">
        {prep.data?.questions.map((q, i) => (
          <li key={q.question} className="space-y-1 rounded-xl border bg-background p-3">
            <p className="text-sm font-medium">
              <span className="mr-1.5 text-muted-foreground tabular-nums">{i + 1}.</span>
              {q.question}
            </p>
            <p className="text-xs text-muted-foreground">{q.why_asked}</p>
            <Bullets items={q.answer_outline} />
            {q.from_profile && (
              <p className="text-xs text-muted-foreground">
                {t('tracker.prep.from_profile', { text: q.from_profile })}
              </p>
            )}
          </li>
        ))}
      </ol>
      {prep.data && <p className="text-xs text-muted-foreground">{t('tracker.prep.ai_note')}</p>}
    </Section>
  )
}

function Sent({ id }: { id: string }) {
  const t = useT()
  const docs = useApplicationDocuments(id, true)
  if (docs.isPending)
    return <p className="text-sm text-muted-foreground">{t('tracker.prep.loading')}</p>
  if (docs.isError) return <ErrorMessage error={docs.error} />
  if (docs.data.length === 0)
    return <p className="text-sm text-muted-foreground">{t('tracker.prep.nothing_sent')}</p>
  return (
    <ul className="space-y-1 text-sm">
      {docs.data.map((d) => (
        <li key={d.document_id}>
          <FileButton
            path={d.download_url}
            name={d.filename}
            className="min-h-6 text-left text-primary underline underline-offset-2"
          >
            {d.filename}
          </FileButton>
        </li>
      ))}
    </ul>
  )
}

/** The job up top: role, company, stage, interview date, fit; and the practice button. */
function Hero({ app }: { app: Application }) {
  const { t, locale } = useI18n()
  const fit = useLatestFit(app.job_id ?? '')
  return (
    <section aria-labelledby="prep-h" className={cn(PANEL, 'flex flex-wrap items-center gap-5')}>
      {fit.data && <FitRing value={fit.data.score} size={64} />}
      <div className="min-w-0 flex-1 space-y-1.5">
        <h2 id="prep-h" className="text-xl font-semibold tracking-tight">
          {app.job_title || app.company_name}
        </h2>
        {app.job_title && <p className="text-sm text-muted-foreground">{app.company_name}</p>}
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <StatusBadge tone={TONE[app.status]}>{t(STATUS_KEY[app.status])}</StatusBadge>
          <span className="inline-flex items-center gap-1 text-muted-foreground">
            <CalendarClock className="size-4" aria-hidden />
            {app.interview_at
              ? t('tracker.prep.interview_at', {
                  date: new Date(app.interview_at).toLocaleString(locale, {
                    dateStyle: 'full',
                    timeStyle: 'short',
                  }),
                })
              : t('tracker.prep.no_date')}
          </span>
        </p>
      </div>
      <Link
        to={askCoachUrl(app.job_id, practicePrompt(app, t))}
        className={buttonVariants({ size: 'sm' })}
      >
        {t('tracker.prep.practise')}
      </Link>
    </section>
  )
}

/** Everything for interview day on one page: the role, where to prepare, what was sent. */
export function PrepPage() {
  const t = useT()
  const { applicationId = '' } = useParams()
  const apps = useApplications()
  const app = apps.data?.find((a) => a.id === applicationId)
  const back = { to: '/tracker', label: t('tracker.proof.back') }
  return (
    <Page title={t('tracker.prep.title')} back={back}>
      {apps.isPending ? (
        <ListSkeleton />
      ) : apps.isError ? (
        <ErrorMessage error={apps.error} />
      ) : !app ? (
        <p>{t('tracker.prep.not_found')}</p>
      ) : (
        <>
          <Hero app={app} />
          <div className="grid items-start gap-4 md:grid-cols-2">
            {(app.contact || app.notes) && (
              <Section title={t('tracker.prep.notes')}>
                {app.contact && (
                  <p className="text-sm">{t('tracker.prep.contact', { contact: app.contact })}</p>
                )}
                {app.notes && <p className="text-sm text-muted-foreground">{app.notes}</p>}
              </Section>
            )}
            {app.job_id && <JobSections jobId={app.job_id} />}
            {app.job_id && <Questions id={app.id} />}
            <Section title={t('tracker.prep.sent')}>
              <Sent id={app.id} />
            </Section>
          </div>
        </>
      )}
    </Page>
  )
}
