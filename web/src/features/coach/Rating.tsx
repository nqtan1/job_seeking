import { ThumbsDown, ThumbsUp } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useT } from '@/i18n'
import { type useMessages, useRateAnswer } from './api'
import { REASONS } from './lib'

type Message = NonNullable<ReturnType<typeof useMessages>['data']>[number]

/** What the person thinks of an answer. A thumbs down counts at once; saying why is optional and
 *  is told to the assistant for the next answers. */
export function Rating({
  conversationId,
  message,
}: {
  conversationId: string | undefined
  message: Message
}) {
  const t = useT()
  const rate = useRateAnswer(conversationId)
  const [asking, setAsking] = useState(false)
  const [note, setNote] = useState(message.rating?.note ?? '')
  const mine = message.rating
  const press = (rating: 1 | -1) => {
    const off = mine?.rating === rating
    setAsking(rating < 0 && !off)
    rate.mutate({ id: message.id, body: { rating: off ? null : rating } })
  }
  const why = (reason: (typeof REASONS)[number]) =>
    rate.mutate({ id: message.id, body: { rating: -1, reason, note: note || null } })
  const send = (e: FormEvent) => {
    e.preventDefault()
    rate.mutate(
      {
        id: message.id,
        body: { rating: -1, reason: mine?.reason ?? 'other', note: note.trim() || null },
      },
      { onSuccess: () => setAsking(false) },
    )
  }
  return (
    <>
      <Button
        size="xs"
        variant="ghost"
        aria-label={t('coach.rate.good')}
        title={t('coach.rate.good')}
        aria-pressed={mine?.rating === 1}
        className="aria-pressed:text-vermilion"
        onClick={() => press(1)}
      >
        <ThumbsUp />
      </Button>
      <Button
        size="xs"
        variant="ghost"
        aria-label={t('coach.rate.bad')}
        title={t('coach.rate.bad')}
        aria-pressed={mine?.rating === -1}
        className="aria-pressed:text-vermilion"
        onClick={() => press(-1)}
      >
        <ThumbsDown />
      </Button>
      {asking && (
        <form onSubmit={send} className="t-ui w-full space-y-2 border-l-2 border-rule pt-1 pl-3">
          <p className="text-ink">{t('coach.rate.why')}</p>
          <div className="flex flex-wrap gap-1.5">
            {REASONS.map((r) => (
              <Button
                key={r}
                type="button"
                size="xs"
                variant="outline"
                aria-pressed={mine?.reason === r}
                className="aria-pressed:border-vermilion aria-pressed:text-vermilion"
                onClick={() => why(r)}
              >
                {t(`coach.rate.${r}`)}
              </Button>
            ))}
          </div>
          <div className="flex gap-2">
            <Input
              value={note}
              maxLength={300}
              onChange={(e) => setNote(e.target.value)}
              aria-label={t('coach.rate.note')}
              placeholder={t('coach.rate.note')}
            />
            <Button type="submit" size="sm" loading={rate.isPending}>
              {t('coach.rate.send')}
            </Button>
          </div>
          <p className="text-soft">{t('coach.rate.used')}</p>
        </form>
      )}
      <ErrorMessage error={rate.error} />
    </>
  )
}
