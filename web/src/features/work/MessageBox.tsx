import { cn } from 'cn'
import { useId, useState } from 'react'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ModelPicker } from '@/components/ModelPicker'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { AttachButton, DraftList } from '@/features/coach/Files'
import { useDraftFiles, useFileDrop } from '@/features/coach/files'
import { useModelChoice } from '@/lib/useModelChoice'
import { usePostMessage } from './api'
import { useWorkText } from './messages'

const BUSY = ['session_running', 'review_pending'] as const

/** Write to the agent, with images or files (picked, dropped or pasted) and the model that works.
 *  While the last session still runs or waits for a review, the 409 is said in plain words (what to
 *  do first), not as an error. */
export function MessageBox({ workId }: { workId: string }) {
  const t = useWorkText()
  const id = useId()
  const post = usePostMessage(workId)
  const draft = useDraftFiles()
  const choice = useModelChoice()
  const drop = useFileDrop(draft, post.isPending)
  const [text, setText] = useState('')
  const code = (post.error as { code?: string } | null)?.code
  const busy = BUSY.find((c) => c === code)
  const ready = !!text.trim() || draft.files.length > 0
  const send = () => {
    if (!ready || post.isPending) return
    post.mutate(
      { message: text.trim(), files: draft.files, model: choice.model },
      {
        onSuccess: () => {
          setText('')
          draft.reset()
        },
      },
    )
  }
  return (
    <form
      className="shrink-0 space-y-2 border-t-2 border-ink bg-paper pt-3"
      onSubmit={(e) => {
        e.preventDefault()
        send()
      }}
    >
      <Label htmlFor={id} className="sr-only">
        {t('work.message')}
      </Label>
      <div
        {...drop.box}
        className={cn(
          'rounded-lg border border-ink/40 bg-paper p-2 focus-within:ring-3 focus-within:ring-ring/40',
          drop.over && 'border-vermilion bg-sheet',
        )}
      >
        <DraftList draft={draft} disabled={post.isPending} />
        <textarea
          id={id}
          rows={2}
          value={text}
          readOnly={post.isPending}
          placeholder={t('work.message_ph')}
          onChange={(e) => setText(e.target.value)}
          onPaste={drop.onPaste}
          onKeyDown={(e) => {
            // Enter sends, Shift+Enter adds a line, an IME composition keeps its Enter
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              send()
            }
          }}
          className="max-h-40 w-full resize-none bg-transparent px-2 py-1.5 text-sm outline-none [field-sizing:content]"
        />
        <div className="flex flex-wrap items-center gap-2 px-1">
          <AttachButton draft={draft} disabled={post.isPending} />
          <ModelPicker choice={choice} disabled={post.isPending} />
          <Button type="submit" className="ml-auto" disabled={!ready} loading={post.isPending}>
            {t('work.send')}
          </Button>
        </div>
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
