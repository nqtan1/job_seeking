import { useState } from 'react'
import { ErrorMessage } from '@/components/ErrorMessage'
import { useDraftFiles } from '@/features/coach/files'
import { MessageField } from '@/features/coach/MessageField'
import { useModelChoice } from '@/lib/useModelChoice'
import { usePostMessage } from './api'
import { useWorkText } from './messages'

/** Write to the agent, with images or files (picked, dropped or pasted) and the model that works.
 *  While the agent works, a message adds to what it does. While a step waits for a review, the 409
 *  is said in plain words (what to do first), not as an error. */
export function MessageBox({ workId, working }: { workId: string; working?: boolean }) {
  const t = useWorkText()
  const post = usePostMessage(workId)
  const draft = useDraftFiles()
  const choice = useModelChoice()
  const [text, setText] = useState('')
  const code = (post.error as { code?: string } | null)?.code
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
        placeholder={t(working ? 'work.message_working' : 'work.message_ph')}
        text={text}
        setText={setText}
        draft={draft}
        choice={choice}
        pending={post.isPending}
        onSend={send}
      />
      {code === 'review_pending' ? (
        <p role="status" className="t-ui text-soft">
          {t('work.busy.review_pending')}
        </p>
      ) : (
        <ErrorMessage error={post.error} />
      )}
    </div>
  )
}
