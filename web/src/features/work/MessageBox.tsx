import { useId, useState } from 'react'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { usePostMessage } from './api'
import { useWorkText } from './messages'

const BUSY = ['session_running', 'review_pending'] as const

/** Write to the agent. While the last session still runs or waits for a review, the 409 is said
 *  in plain words (what to do first), not as an error. */
export function MessageBox({ workId }: { workId: string }) {
  const t = useWorkText()
  const id = useId()
  const post = usePostMessage(workId)
  const [text, setText] = useState('')
  const code = (post.error as { code?: string } | null)?.code
  const busy = BUSY.find((c) => c === code)
  const send = () => {
    const message = text.trim()
    if (message) post.mutate(message, { onSuccess: () => setText('') })
  }
  return (
    <form
      className="sticky bottom-0 z-10 space-y-2 border-t-2 border-ink bg-paper pt-3 pb-3"
      onSubmit={(e) => {
        e.preventDefault()
        send()
      }}
    >
      <Label htmlFor={id} className="sr-only">
        {t('work.message')}
      </Label>
      <div className="flex items-end gap-2">
        <Textarea
          id={id}
          rows={2}
          value={text}
          placeholder={t('work.message_ph')}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            // Enter sends, Shift+Enter adds a line, an IME composition keeps its Enter
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              send()
            }
          }}
        />
        <Button type="submit" loading={post.isPending}>
          {t('work.send')}
        </Button>
      </div>
      {busy ? (
        <p role="status" className="t-ui text-soft">
          {t(`work.busy.${busy}`)}
        </p>
      ) : (
        <ErrorMessage error={post.error} />
      )}
    </form>
  )
}
