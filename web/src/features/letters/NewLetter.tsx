import { useEffect, useState } from 'react'
import { jobLabel } from '@/features/job-search/label'
import { useForm, useWatch, type UseFormRegister, type UseFormSetValue } from 'react-hook-form'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { ErrorMessage } from '@/components/ErrorMessage'
import { StepProgress } from '@/components/StepProgress'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Button } from '@/components/ui/button'
import { Panel } from '@/components/Panel'
import { Label } from '@/components/ui/label'
import { LANG_NAMES, LANGS, useI18n, type Lang } from '@/i18n'
import { useJobs, type Job } from '@/features/job-search/api'
import { MotivationBlock } from './MotivationBlock'
import { useCreateLetter, type LetterIn } from './api'

// A shorter answer is a slogan, not a reason.
const REAL_CHARS = 20

const OPTIONS = {
  language: LANGS,
  tone: ['professional', 'warm', 'confident', 'academic', 'formal'],
  length: ['short', 'standard', 'detailed'],
  company_type: ['corporate', 'startup', 'phd'],
  template: ['classic', 'modern', 'compact', 'lettre_fr'],
} as const

function NoJobsHint() {
  const { t } = useI18n()
  return (
    <p className="text-muted-foreground">
      {t('letters.new.no_jobs').split('{link}')[0]}
      <Link
        to="/jobs"
        className="underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center"
      >
        {t('letters.new.jobs_link')}
      </Link>
      {t('letters.new.no_jobs').split('{link}')[1]}
    </p>
  )
}

function JobSelect({
  jobs,
  register,
  setValue,
}: {
  jobs: Job[] | undefined
  register: UseFormRegister<LetterIn>
  setValue: UseFormSetValue<LetterIn>
}) {
  const { t } = useI18n()
  return (
    <div className="space-y-1 sm:col-span-3">
      <Label htmlFor="job_id">{t('letters.new.job')}</Label>
      <NativeSelect
        id="job_id"
        className="w-full"
        {...register('job_id', {
          required: true,
          // The answers belong to one job: never carry them over to another.
          onChange: () => {
            setValue('answers', [])
            setValue('highlights', [])
          },
        })}
      >
        <NativeSelectOption value="" disabled>
          {t('letters.new.choose_job')}
        </NativeSelectOption>
        {jobs?.map((j) => (
          <NativeSelectOption key={j.id} value={j.id}>
            {jobLabel(j)}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </div>
  )
}

function OptionSelects({ register }: { register: UseFormRegister<LetterIn> }) {
  const { t } = useI18n()
  const optionLabel = (k: keyof typeof OPTIONS, o: string) =>
    k === 'language'
      ? LANG_NAMES[o as Lang]
      : t(`letters.${k === 'company_type' ? 'company' : k}.${o}` as never)
  return (
    <>
      {(Object.keys(OPTIONS) as (keyof typeof OPTIONS)[]).map((k) => (
        <div className="space-y-1" key={k}>
          <Label htmlFor={k}>{t(`letters.new.${k}`)}</Label>
          <NativeSelect id={k} className="w-full" {...register(k)}>
            {OPTIONS[k].map((o) => (
              <NativeSelectOption key={o} value={o}>
                {optionLabel(k, o)}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
      ))}
    </>
  )
}

function StyleOptions({ register }: { register: UseFormRegister<LetterIn> }) {
  const { t } = useI18n()
  return (
    <details className="rounded-lg border p-3 sm:col-span-3">
      <summary className="cursor-pointer text-sm font-medium">{t('letters.new.style')}</summary>
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <OptionSelects register={register} />
      </div>
    </details>
  )
}

function ModeChoice({ register }: { register: UseFormRegister<LetterIn> }) {
  const { t } = useI18n()
  return (
    <fieldset className="space-y-1 sm:col-span-3">
      <legend className="text-sm font-medium">{t('letters.new.who')}</legend>
      <div className="flex flex-wrap gap-2">
        {(
          [
            ['ai', t('letters.new.mode_ai'), t('letters.new.mode_ai_hint')],
            ['own_words', t('letters.new.mode_own'), t('letters.new.mode_own_hint')],
          ] as const
        ).map(([value, title, hint]) => (
          <label
            key={value}
            className="flex min-w-48 flex-1 cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/5"
          >
            <input type="radio" value={value} className="mt-1" {...register('mode')} />
            <span>
              <span className="block font-medium">{title}</span>
              <span className="text-muted-foreground">{hint}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}

/** The new-letter form: job, options, who writes, motivation; opens the editor when done. */
export function NewLetter() {
  const { t, lang } = useI18n()
  const steps = [t('letters.new.step1'), t('letters.new.step2'), t('letters.new.step3')]
  const jobs = useJobs()
  const create = useCreateLetter()
  const navigate = useNavigate()
  const letterId = create.letterId
  const [skippedFor, setSkippedFor] = useState('')
  const [params] = useSearchParams()
  const { register, handleSubmit, control, setValue } = useForm<LetterIn>({
    defaultValues: {
      job_id: params.get('job') ?? '',
      highlights: [],
      motivation: '',
      answers: [],
      mode: 'ai',
      language: lang,
      tone: 'professional',
      length: 'standard',
      company_type: 'corporate',
      template: 'classic',
    },
  })
  const [jobId, highlights, motivation, mode, language, answers] = useWatch({
    control,
    name: ['job_id', 'highlights', 'motivation', 'mode', 'language', 'answers'],
  })
  const ready =
    (motivation ?? '').trim().length >= REAL_CHARS ||
    (answers ?? []).some((a) => a.answer.trim().length >= REAL_CHARS)
  const skipped = skippedFor === jobId
  const own = mode === 'own_words'
  // The editor learns from the navigation state that the letter was written without reasons.
  const noReasons = !own && !ready
  useEffect(() => {
    if (letterId) navigate(`/letters/${letterId}`, { state: { noReasons } })
  }, [letterId, navigate, noReasons])
  return (
    <Panel title={t('letters.new.title')}>
      {jobs.data?.length === 0 ? (
        <NoJobsHint />
      ) : (
        <form
          className="grid gap-3 sm:grid-cols-3"
          onSubmit={handleSubmit((v) =>
            create.create({ ...v, answers: (v.answers ?? []).filter((a) => a.answer.trim()) }),
          )}
        >
          <JobSelect jobs={jobs.data} register={register} setValue={setValue} />
          <ModeChoice register={register} />
          <MotivationBlock
            key={`${jobId}-${language}`}
            own={own}
            jobId={jobId}
            language={language ?? lang}
            highlights={highlights ?? []}
            note={motivation ?? ''}
            ready={ready}
            skipped={skipped}
            onSkip={() => setSkippedFor(jobId)}
            onHighlights={(v) => setValue('highlights', v)}
            onNote={(v) => setValue('motivation', v)}
            onAnswers={(v) => setValue('answers', v)}
          />
          <StyleOptions register={register} />
          {create.running && (
            <div className="sm:col-span-3">
              <StepProgress steps={steps} />
            </div>
          )}
          <ErrorMessage error={create.error} />
          <Button
            type="submit"
            className="sm:w-fit"
            loading={create.running}
            disabled={!own && !ready && !skipped}
          >
            {create.running
              ? t('letters.new.preparing')
              : mode === 'own_words'
                ? t('letters.new.create_own')
                : t('letters.new.generate')}
          </Button>
        </form>
      )}
    </Panel>
  )
}
