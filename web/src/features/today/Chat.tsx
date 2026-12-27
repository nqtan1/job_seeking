import { Maximize2, MessageCircle, SquarePen } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { AiNote } from '@/components/AiNote'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Button, buttonVariants } from '@/components/ui/button'
import { useMessages } from '@/features/coach/api'
import { ChatHome, Composer } from '@/features/coach/ChatParts'
import { useChatScope, useJobFocus } from '@/features/coach/about'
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
  const t = useT()
  return (
    <>
      {/* a phone has one place to chat, a whole screen: here only the way in */}
      <Link
        to={s.chat ? `/chat/${s.chat}` : '/chat'}
        className="flex min-h-12 items-center gap-3 rounded-full border border-ink/40 bg-sheet px-4 text-base text-soft outline-offset-2 focus-visible:outline-2 focus-visible:outline-vermilion md:hidden"
      >
        <MessageCircle className="size-5 shrink-0 text-vermilion" aria-hidden />
        {t('coach.placeholder')}
      </Link>
      <ChatColumn
        key={visit}
        id={s.chat || undefined}
        onOpened={(chat) => set({ chat })}
        onNew={() => {
          set({ chat: '' })
          setVisit((n) => n + 1)
        }}
      />
    </>
  )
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
  const job = useJobFocus(p.id)
  const scope = useChatScope(p.id)
  const chat = useChatTurn(p.id, job.draft, null, '', history.data, null, p.onOpened, scope.draft)
  const { pending } = chat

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
      className="flex min-w-0 flex-col rounded-(--control-radius) border border-rule bg-paper p-3 max-md:hidden pane:h-full lg:p-4"
    >
      <header className="flex shrink-0 flex-wrap items-center gap-1 border-b border-rule pb-2">
        <h2 id="chat-h" className="t-caps mr-auto text-ink">
          {text('d.ask')}
        </h2>
        {p.id && (
          <Button size="sm" variant="ghost" disabled={!!pending} onClick={p.onNew}>
            <SquarePen /> {t('nav.new_chat')}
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
            <ChatHome chief={!job.draft} send={chat.send} />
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
        text={chat.text}
        setText={chat.setText}
        draft={chat.draft}
        choice={chat.choice}
        scope={scope.bar}
        pending={!!pending}
        send={chat.send}
        chat={p.id}
        say={chat.say}
        onStop={chat.stop}
        focus={job.focus}
      />
    </section>
  )
}
