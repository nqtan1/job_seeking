import { useEffect, useRef, useState } from 'react'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Kicker } from '@/components/type/Kicker'
import { Textarea } from '@/components/ui/textarea'
import { useT, type Lang } from '@/i18n'
import { useLatestFit } from '@/features/fit/api'
import { useMotivationQuestions } from './api'

const MAX_HIGHLIGHTS = 5
const MAX_ANSWER = 800

type Answer = { question: string; answer: string }

/** The three questions of one job, fetched once, and the text typed for each. */
function useQuestions(jobId: string, language: Lang, onAnswers: (v: Answer[]) => void) {
  const { mutate, data, isPending, isError, error } = useMotivationQuestions()
  const [texts, setTexts] = useState<string[]>([])
  const [attempt, setAttempt] = useState(0)
  const questions = data?.questions ?? []
  const fetched = useRef('')

  // The block is keyed by job and language: one fetch per choice (the ref survives StrictMode).
  useEffect(() => {
    const key = `${jobId}-${attempt}`
    if (!jobId || fetched.current === key) return
    fetched.current = key
    mutate(
      { job_id: jobId, language },
      {
        onSuccess: (r) => {
          setTexts([])
          onAnswers(r.questions.map((q) => ({ question: q.question, answer: '' })))
        },
      },
    )
  }, [jobId, language, attempt, mutate, onAnswers])

  const setText = (i: number, text: string) => {
    const next = questions.map((_, n) => (n === i ? text : (texts[n] ?? '')))
    setTexts(next)
    onAnswers(questions.map((q, n) => ({ question: q.question, answer: next[n] })))
  }
  return {
    questions,
    texts,
    isPending,
    isError,
    error,
    setText,
    retry: () => setAttempt(attempt + 1),
  }
}

/** The candidate's own voice for the letter, and the main step of the form. The three questions
 *  about THIS job are fetched as soon as a job is chosen; the answers are what makes the letter
 *  personal. Also: tap the strengths to put forward. */
export function MotivationBlock({
  own,
  jobId,
  language,
  highlights,
  note,
  ready,
  skipped,
  onHighlights,
  onNote,
  onAnswers,
  onSkip,
}: {
  /** The user writes the letter: their text is kept word for word. */
  own: boolean
  jobId: string
  language: Lang
  highlights: string[]
  note: string
  /** At least one answer (or the note) is a real reason. */
  ready: boolean
  /** The person chose to write without their reasons. */
  skipped: boolean
  onHighlights: (v: string[]) => void
  onNote: (v: string) => void
  /** Called with every question and the current text of each answer. */
  onAnswers: (v: Answer[]) => void
  onSkip: () => void
}) {
  const t = useT()
  const qs = useQuestions(jobId, language, onAnswers)
  const { questions, texts, isPending, isError, error } = qs

  return (
    <section aria-labelledby="motivation-title" className="space-y-3 sm:col-span-3">
      <div>
        <Kicker group="personal">{t('letters.motivation.kicker')}</Kicker>
        <h3 id="motivation-title" className="t-display text-xl">
          {t('letters.motivation.why_want')}
        </h3>
        <p className="text-sm text-muted-foreground">{t('letters.motivation.intro')}</p>
      </div>
      {!jobId && (
        <p className="text-sm text-muted-foreground">{t('letters.motivation.choose_job')}</p>
      )}
      {isPending && (
        <p role="status" className="text-sm text-muted-foreground">
          {t('letters.motivation.preparing')}
        </p>
      )}
      {isError && (
        <>
          <ErrorMessage error={error} />
          <Button type="button" variant="outline" size="sm" onClick={() => qs.retry()}>
            {t('letters.motivation.retry')}
          </Button>
        </>
      )}
      {questions.map((q, i) => (
        <AnswerField
          key={q.question}
          q={q}
          i={i}
          value={texts[i] ?? ''}
          onChange={(v) => qs.setText(i, v)}
        />
      ))}
      {questions.length > 0 && <NoteField own={own} note={note} onNote={onNote} />}
      {questions.length > 0 && (
        <p className="text-sm text-muted-foreground">{t('letters.motivation.reassure')}</p>
      )}
      <StrengthsPicker
        own={own}
        jobId={jobId}
        highlights={highlights}
        onHighlights={onHighlights}
      />
      <SkipNotice show={!own && !ready && !!jobId} skipped={skipped} onSkip={onSkip} />
    </section>
  )
}

function StrengthsPicker({
  own,
  jobId,
  highlights,
  onHighlights,
}: {
  own: boolean
  jobId: string
  highlights: string[]
  onHighlights: (v: string[]) => void
}) {
  const t = useT()
  const fit = useLatestFit(jobId)
  const strengths = fit.data?.data.strengths ?? []
  const toggle = (s: string) =>
    onHighlights(
      highlights.includes(s)
        ? highlights.filter((h) => h !== s)
        : [...highlights, s].slice(0, MAX_HIGHLIGHTS),
    )
  return (
    <div className="space-y-1">
      <Label>{t('letters.motivation.why_fit')}</Label>
      {strengths.length > 0 ? (
        <>
          <p className="text-sm text-muted-foreground">
            {t(own ? 'letters.motivation.tap_own' : 'letters.motivation.tap_ai', {
              max: MAX_HIGHLIGHTS,
            })}
          </p>
          <div className="flex flex-wrap gap-2">
            {strengths.map((s) => (
              <Button
                key={s}
                type="button"
                size="sm"
                variant={highlights.includes(s) ? 'default' : 'outline'}
                aria-pressed={highlights.includes(s)}
                onClick={() => toggle(s)}
                className="h-auto whitespace-normal py-1 text-left"
              >
                {s}
              </Button>
            ))}
          </div>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          {jobId ? t('letters.motivation.fit_auto') : t('letters.motivation.choose_job')}
        </p>
      )}
    </div>
  )
}

function AnswerField({
  q,
  i,
  value,
  onChange,
}: {
  q: { question: string; hint: string }
  i: number
  value: string
  onChange: (v: string) => void
}) {
  const t = useT()
  return (
    <div className="space-y-1">
      <Label htmlFor={`answer-${i}`}>
        {i + 1}. {q.question}
      </Label>
      <Textarea
        id={`answer-${i}`}
        rows={5}
        maxLength={MAX_ANSWER}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-describedby={`answer-hint-${i}`}
      />
      <p id={`answer-hint-${i}`} className="text-xs text-muted-foreground">
        {q.hint} · {t('letters.motivation.how_long')}
      </p>
    </div>
  )
}

function NoteField({
  own,
  note,
  onNote,
}: {
  own: boolean
  note: string
  onNote: (v: string) => void
}) {
  const t = useT()
  return (
    <div className="space-y-1">
      <Label htmlFor="motivation">
        {own ? t('letters.motivation.note_own') : t('letters.motivation.note_ai')}
      </Label>
      <Textarea
        id="motivation"
        rows={3}
        maxLength={1500}
        value={note}
        onChange={(e) => onNote(e.target.value)}
      />
    </div>
  )
}

function SkipNotice({
  show,
  skipped,
  onSkip,
}: {
  show: boolean
  skipped: boolean
  onSkip: () => void
}) {
  const t = useT()
  if (!show) return null
  return (
    <div
      role="status"
      className="space-y-1 rounded-md border border-dashed border-vermilion/60 p-3 text-sm"
    >
      <p>{skipped ? t('letters.motivation.skipped') : t('letters.motivation.need_more')}</p>
      {!skipped && (
        <Button type="button" variant="link" className="h-auto p-0 underline" onClick={onSkip}>
          {t('letters.motivation.skip')}
        </Button>
      )}
    </div>
  )
}
