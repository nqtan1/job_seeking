import { Target } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useNavigate, useParams } from 'react-router'
import { EmptyState } from '@/components/EmptyState'
import { ErrorMessage } from '@/components/ErrorMessage'
import { FitRing } from '@/components/FitRing'
import { Page } from '@/components/Page'
import { ListSkeleton } from '@/components/Skeleton'
import { StepProgress } from '@/components/StepProgress'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { DeleteJobButton } from '@/features/job-search/DeleteJobButton'
import { ApplyActions } from '@/features/pipeline/ApplyActions'
import { useT } from '@/i18n'
import { PANEL } from '@/lib/ui'
import { JobDescription } from './JobDescription'
import { NextSteps } from '@/features/pipeline/NextSteps'
import { Points } from './Points'
import { useJob, useLatestFit, useRunFit, type CompanyType, type Fit } from './api'
import { cn } from 'cn'

const VERDICTS = ['go', 'maybe', 'no_go']

/** The verdict up top (ring, match, summary), then the points as cards. */
function Report({ fit, bar }: { fit: Fit; bar: ReactNode }) {
  const t = useT()
  const d = fit.data
  // The advice card fills the row when it would otherwise sit alone in it.
  const points = [d.strengths, d.gaps, d.key_missing_requirements].filter((p) => p.length)
  return (
    <>
      <section
        aria-labelledby="verdict-h"
        className={cn(PANEL, 'flex flex-wrap items-center gap-5')}
      >
        <FitRing value={fit.score} size={88} />
        <div className="min-w-0 flex-1 space-y-1">
          <h2 id="verdict-h" className="text-xl font-semibold tracking-tight">
            {VERDICTS.includes(d.recommendation)
              ? t(`fit.${d.recommendation}` as 'fit.go')
              : d.recommendation}
          </h2>
          {d.summary && <p className="text-sm text-muted-foreground">{d.summary}</p>}
          <p className="text-xs text-muted-foreground">{t('fit.disclaimer')}</p>
        </div>
        {bar}
      </section>
      <div className="grid items-start gap-4 md:grid-cols-2">
        <Points title={t('fit.strengths')} items={d.strengths} tone="success" />
        <Points title={t('fit.gaps')} items={d.gaps} tone="warning" />
        <Points title={t('fit.missing_reqs')} items={d.key_missing_requirements} tone="danger" />
        {d.constructive_feedback && (
          <section className={cn(PANEL, 'space-y-2', points.length % 2 === 0 && 'md:col-span-2')}>
            <h3 className="font-semibold">{t('jobs.close_gap')}</h3>
            <p className="text-sm text-muted-foreground">{d.constructive_feedback}</p>
          </section>
        )}
      </div>
    </>
  )
}

/** Company type + run / re-run, in one row (in the verdict card once there is one). */
function RunBar(p: {
  run: ReturnType<typeof useRunFit>
  hasFit: boolean
  type: CompanyType
  setType: (t: CompanyType) => void
}) {
  const t = useT()
  const { type, setType } = p
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="space-y-1">
        <Label htmlFor="company-type">{t('fit.company_type')}</Label>
        <NativeSelect
          id="company-type"
          value={type}
          onChange={(e) => setType(e.target.value as CompanyType)}
          className="w-fit"
        >
          <NativeSelectOption value="corporate">{t('fit.corporate')}</NativeSelectOption>
          <NativeSelectOption value="startup">{t('fit.startup')}</NativeSelectOption>
          <NativeSelectOption value="phd">{t('fit.phd')}</NativeSelectOption>
        </NativeSelect>
      </div>
      <Button
        variant={p.hasFit ? 'outline' : 'default'}
        loading={p.run.isPending}
        onClick={() => p.run.mutate(type)}
      >
        {p.run.isPending ? t('jobs.analysing') : p.hasFit ? t('fit.rerun') : t('fit.analyse')}
      </Button>
    </div>
  )
}

export function FitPage() {
  const t = useT()
  const steps = [t('fit.step_profile'), t('fit.step_compare'), t('fit.step_write')]
  const { jobId = '' } = useParams()
  const job = useJob(jobId)
  const latest = useLatestFit(jobId)
  const run = useRunFit(jobId)
  // one choice for both bars: the one before the first fit and the one in the report after it
  const [type, setType] = useState<CompanyType>('corporate')
  const navigate = useNavigate()
  const back = { to: '/jobs', label: t('fit.back') }

  if (job.isPending || latest.isPending || job.isError || latest.isError)
    return (
      <Page title={t('fit.title')} back={back}>
        {job.isPending || latest.isPending ? (
          <ListSkeleton />
        ) : (
          <ErrorMessage error={job.error ?? latest.error} />
        )}
      </Page>
    )

  const fit = run.data ?? latest.data
  return (
    <Page
      title={job.data.data.title}
      description={job.data.data.company.name?.trim() || t('jobs.company_unset')}
      back={back}
      actions={fit && <ApplyActions jobId={jobId} jobSource={job.data.source} />}
    >
      {run.isPending && <StepProgress steps={steps} />}
      {run.isError && <ErrorMessage error={run.error} />}
      {fit ? (
        <Report fit={fit} bar={<RunBar run={run} hasFit type={type} setType={setType} />} />
      ) : (
        <EmptyState
          icon={Target}
          title={t('fit.empty_title')}
          description={t('fit.empty_desc')}
          action={<RunBar run={run} hasFit={false} type={type} setType={setType} />}
        />
      )}
      <NextSteps job={job.data} track={false} />
      <JobDescription job={job.data} />
      <section className={cn(PANEL, 'space-y-3')}>
        <h2 className="font-semibold">{t('fit.delete_title')}</h2>
        <p className="text-sm text-muted-foreground">{t('fit.delete_desc')}</p>
        <DeleteJobButton
          id={jobId}
          title={job.data.data.title}
          onDeleted={() => navigate('/jobs')}
        />
      </section>
    </Page>
  )
}
