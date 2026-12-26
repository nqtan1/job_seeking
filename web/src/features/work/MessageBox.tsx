import { useState } from 'react'
import { ErrorMessage } from '@/components/ErrorMessage'
import { useDraftFiles } from '@/features/coach/files'
import { MessageField } from '@/features/coach/MessageField'
import { useModelChoice } from '@/lib/useModelChoice'
import { usePostMessage } from './api'
import { useWorkText } from './messages'

const BUSY = ['session_running', 'review_pending'] as const

/** Write to the agent, with images or files (picked, dropped or pasted) and the model that works.
 *  While the last session still runs or waits for a review, the 409 is said in plain words (what to
 *  do first), not as an error. */
export function MessageBox({ workId }: { workId: string }) {
  const t = useWorkText()
  const post = usePostMessage(workId)
  const draft = useDraftFiles()
  const choice = useModelChoice()
  const [text, setText] = useState('')
  const code = (post.error as { code?: string } | null)?.code
  const busy = BUSY.find((c) => c === code)
  const send = () =>
    post.mutate(
      { message: text.trim(), files: draft.files, model: choice.model },
      {
        onSuccess: () => {
          // words dictated while it was on its way stay for the next message
          setText((now) => (now.startsWith(text) ? now.slice(text.length).trimStart() : now))
          draft.reset()
        },
      },
    )
  return (
    <div className="flex min-h-0 flex-col">
      <MessageField
        label={t('work.message')}
        placeholder={t('work.message_ph')}
        text={text}
        setText={setText}
        draft={draft}
        choice={choice}
        pending={post.isPending}
        onSend={send}
      />
      {busy ? (
        <p role="status" className="t-ui text-soft">
          {t(`work.busy.${busy}`)}
        </p>
      ) : (
        <ErrorMessage error={post.error} />
      )}
    </div>
  )
}
