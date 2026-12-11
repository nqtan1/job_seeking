import { Target } from 'lucide-react'
import { useState } from 'react'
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
import { JobDescription } from './JobDescription'
import { NextSteps, Points } from './NextSteps'
import { useJob, useLatestFit, useRunFit, type CompanyType, type Fit } from './api'

const VERDICTS = ['go', 'maybe', 'no_go']
const CARD = 'rounded-2xl border bg-card p-5 shadow-xs'

/** The verdict up top (ring, match, summary), then the points as cards. */
function Report({ fit }: { fit: Fit }) {
  const t = useT()
  const d = fit.data
  return (
    <>
      <section aria-labelledby="verdict-h" className={`${CARD} flex flex-wrap items-center gap-5`}>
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
      </section>
      <div className="grid items-start gap-4 md:grid-cols-2">
        <Points title={t('fit.strengths')} items={d.strengths} tone="success" />
        <Points title={t('fit.gaps')} items={d.gaps} tone="warning" />
        <Points title={t('fit.missing_reqs')} items={d.key_missing_requirements} tone="danger" />
        {d.constructive_feedback && (
          <section className="space-y-2 rounded-2xl border bg-card p-4 shadow-xs">
            <h3 className="font-semibold">{t('jobs.close_gap')}</h3>
            <p className="text-sm text-muted-foreground">{d.constructive_feedback}</p>
          </section>
        )}
      </div>
    </>
  )
}

/** Company type + run / re-run, in one row. */
function RunBar(p: { run: ReturnType<typeof useRunFit>; hasFit: boolean }) {
  const t = useT()
  const [type, setType] = useState<CompanyType>('corporate')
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
      <RunBar run={run} hasFit={!!fit} />
      {run.isPending && <StepProgress steps={steps} />}
      {run.isError && <ErrorMessage error={run.error} />}
      {fit ? (
        <Report fit={fit} />
      ) : (
        <EmptyState icon={Target} title={t('fit.empty_title')} description={t('fit.empty_desc')} />
      )}
      <NextSteps jobId={jobId} source={job.data.source} />
      <JobDescription job={job.data} />
      <section className={`${CARD} space-y-3`}>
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
