import { Bookmark } from 'lucide-react'
import { Spinner } from '@/components/Spinner'
import { Button } from '@/components/ui/button'
import { registerMessages, useI18n } from '@/i18n'
import { results } from '@/i18n/messages/results'
import { track } from '@/lib/analytics'
import { describeError } from '@/lib/problem'
import { toast } from '@/lib/toast'
import { useMe } from '@/lib/me'
import { useKeepAsNote } from './api'

registerMessages(results)

const MAX_BODY = 20000 // the notes API limit

/** "Keep" a finished run's result as a note (ADR 0046): runs are swept after 30 days, notes stay. */
export function KeepButton({
  result,
  text = typeof result.text === 'string' ? result.text : JSON.stringify(result, null, 2),
  at,
  name,
}: {
  result: Record<string, unknown>
  /** The result as the page words it; without it, its `text` field or the raw fields. */
  text?: string
  at: string
  name?: string // the flow's name: the note is found by it
}) {
  const { t, locale } = useI18n()
  const keep = useKeepAsNote()
  const me = useMe()
  const save = () =>
    keep.mutate(
      {
        title: name
          ? `${name}, ${new Date(at).toLocaleString(locale)}`.slice(0, 200)
          : t('results.keep.title', { date: new Date(at).toLocaleString(locale) }),
        body: text.slice(0, MAX_BODY),
      },
      {
        onSuccess: () => {
          track('result_kept')
          toast(t('results.keep.done'))
        },
        onError: (e) => toast(describeError(e)), // a small button: no room for an inline error
      },
    )
  if (!me.data?.results_enabled) return null // it would point at a page this account cannot see
  return (
    <Button
      variant="outline"
      size="sm"
      title={t('results.keep.hint')}
      disabled={keep.isPending || keep.isSuccess}
      onClick={save}
    >
      {keep.isPending ? <Spinner /> : <Bookmark data-icon="inline-start" />}
      {keep.isSuccess ? t('results.keep.done') : t('results.keep')}
    </Button>
  )
}
