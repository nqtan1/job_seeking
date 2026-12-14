import { ThumbsDown, ThumbsUp } from 'lucide-react'
import { useId, useState } from 'react'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Spinner } from '@/components/Spinner'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { registerMessages, useT } from '@/i18n'
import { results } from '@/i18n/messages/results'
import { track } from '@/lib/analytics'
import { useSetFeedback } from './api'

registerMessages(results) // used outside the Results page too (the run page)

type Value = 1 | -1 | null

/** Thumbs up or down, saved at once; then an optional note, which the flow's next run reads. A
 *  note is only asked for with a rating: alone it would never be learned from. */
export function Rating({
  runId,
  rating: saved,
  note: savedNote,
}: {
  runId: string
  rating?: Value
  note?: string | null
}) {
  const t = useT()
  const set = useSetFeedback()
  const [rating, setRating] = useState<Value>(saved ?? null)
  const [note, setNote] = useState(savedNote ?? '')
  const id = useId()
  const send = (value: Value) => {
    const body = { rating: value, note: value === null ? null : note.trim() || null }
    set.mutate({ runId, body })
    if (value !== null) track('result_rated', { rating: value })
  }
  const pick = (value: 1 | -1) => {
    const next = rating === value ? null : value
    setRating(next)
    if (next === null) setNote('')
    send(next)
  }
  return (
    <section aria-label={t('results.rate')} className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">{t('results.rate')}</span>
        {([1, -1] as const).map((v) => {
          const Icon = v === 1 ? ThumbsUp : ThumbsDown
          return (
            <Button
              key={v}
              size="icon"
              variant={rating === v ? 'default' : 'outline'}
              aria-pressed={rating === v}
              aria-label={t(v === 1 ? 'results.rate.up' : 'results.rate.down')}
              disabled={set.isPending}
              onClick={() => pick(v)}
            >
              <Icon />
            </Button>
          )
        })}
        {set.isPending && <Spinner />}
        <span role="status" className="text-xs text-muted-foreground">
          {set.isSuccess && t('results.rate.saved')}
        </span>
      </div>
      {rating !== null && (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault()
            send(rating)
          }}
        >
          <label htmlFor={id} className="block text-xs text-muted-foreground">
            {t('results.rate.note')}
          </label>
          <Textarea
            id={id}
            rows={2}
            maxLength={500}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <Button type="submit" size="sm" variant="outline" disabled={set.isPending}>
            {t('results.rate.save')}
          </Button>
        </form>
      )}
      <ErrorMessage error={set.error} />
    </section>
  )
}
