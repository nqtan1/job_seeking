import { Maximize2, Plus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { AiNote } from '@/components/AiNote'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Button, buttonVariants } from '@/components/ui/button'
import { useConversation, useMessages, useSetFocus } from '@/features/coach/api'
import { ChatHome, Composer } from '@/features/coach/ChatParts'
import { Announce, Transcript } from '@/features/coach/Transcript'
import { useChatTurn } from '@/features/coach/turn'
import { useT } from '@/i18n'
import { useSearchState } from '@/lib/useSearchState'
import { useTodayText } from './messages'

/** The Assistant as a column of Today: the same chat as `/chat`, answered in place. The open chat is
 *  in the address (`?chat=<id>`), so a reload keeps it. */
export function Chat() {
  const [s, set] = useSearchState(['chat'] as const)
  const [visit, setVisit] = useState(0) // "New chat" starts from a clean column
  return (
    <ChatColumn
      key={visit}
      id={s.chat || undefined}
      onOpened={(chat) => set({ chat })}
      onNew={() => {
        set({ chat: '' })
        setVisit((n) => n + 1)
      }}
    />
  )
}

/** `?ask=1` (the phone bar's Ask) puts the cursor in the box. */
function useAskFocus() {
  const box = useRef<HTMLTextAreaElement>(null)
  const [s, set] = useSearchState(['ask'] as const)
  useEffect(() => {
    if (!s.ask) return
    box.current?.focus()
    set({ ask: '' })
  }, [s.ask, set])
  return box
}

function ChatColumn(p: {
  id: string | undefined
  onOpened: (id: string) => void
  onNew: () => void
}) {
  const t = useT()
  const text = useTodayText()
  const navigate = useNavigate()
  const history = useMessages(p.id)
  const conversation = useConversation(p.id)
  const setFocus = useSetFocus(p.id)
  const [draftJob, setDraftJob] = useState<string | null>(null)
  const chat = useChatTurn(p.id, draftJob, null, '', history.data, null, p.onOpened)
  const { pending } = chat

  const box = useAskFocus()

  // follow the reply inside the column only: scrollIntoView would move the whole page
  const log = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [history.data, pending])

  const all = history.data ?? []
  const full = p.id ? `/chat/${p.id}` : '/chat'
  return (
    <section
      aria-labelledby="chat-h"
      className="flex min-w-0 flex-col rounded-(--control-radius) border border-rule bg-paper p-3 pane:h-full lg:p-4"
    >
      <header className="flex shrink-0 flex-wrap items-center gap-1 border-b border-rule pb-2">
        <h2 id="chat-h" className="t-caps mr-auto text-ink">
          {text('d.ask')}
        </h2>
        {p.id && (
          <Button size="sm" variant="ghost" disabled={!!pending} onClick={p.onNew}>
            <Plus /> {t('nav.new_chat')}
          </Button>
        )}
        <Link
          to={full}
          aria-label={text('d.ask_full')}
          title={text('d.ask_full')}
          className={buttonVariants({ size: 'icon', variant: 'ghost' })}
        >
          <Maximize2 />
        </Link>
      </header>
      {/* `relative`: the screen-reader line inside must not stretch the page */}
      <div
        ref={log}
        className="relative min-h-0 flex-1 space-y-5 overflow-y-auto py-3 flow:max-h-[60dvh]"
      >
        {history.isError && <ErrorMessage error={history.error} />}
        {!p.id && !pending && (
          <div className="flow:hidden">
            <ChatHome send={chat.send} />
          </div>
        )}
        <Transcript
          conversationId={p.id}
          shown={pending?.replacing ? all.slice(0, -2) : all}
          pending={pending}
          lastUser={all.findLast((m) => m.role === 'user')?.content}
          regenerate={chat.regenerate}
          send={chat.send}
          // a source, a job or a run opens beside the chat, on its own page
          show={(patch) =>
            navigate(`${full}?${new URLSearchParams({ pane: 'sources', ...patch })}`)
          }
        />
        {all.at(-1)?.role === 'assistant' && !pending && <AiNote />}
        {chat.error != null && <ErrorMessage error={chat.error} />}
        <Announce said={chat.said} />
      </div>
      <Composer
        box={box}
        text={chat.text}
        setText={chat.setText}
        draft={chat.draft}
        choice={chat.choice}
        pending={!!pending}
        send={chat.send}
        onStop={chat.stop}
        focus={{
          jobId: p.id ? (conversation.data?.job_id ?? null) : draftJob,
          focus: conversation.data?.focus,
          disabled: setFocus.isPending,
          onChange: (id) => (p.id ? setFocus.mutate(id) : setDraftJob(id)),
        }}
      />
    </section>
  )
}
