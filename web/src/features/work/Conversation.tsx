import { useState } from 'react'
import { Modal } from '@/components/Modal'
import { FileDetail, MadeFiles, SentFiles } from '@/features/coach/Files'
import type { ChatFile } from '@/features/coach/files'
import { useI18n, useT } from '@/i18n'
import { reasonText } from '@/lib/reasons'
import type { RunView } from '@/lib/useRunEvents'
import type { Claim, Source, Work } from './api'
import { Answer } from './Answer'
import { LiveSteps } from './LiveSteps'
import { useStickToEnd } from './lib'
import { MessageBox } from './MessageBox'
import { useWorkText } from './messages'
import { TodoList } from './TodoList'

/** Why the last session stopped, and what its to-do list had left. */
function Stopped({ session, onHow }: { session: Work['sessions'][number]; onHow: () => void }) {
  const t = useWorkText()
  const { lang } = useI18n()
  return (
    <>
      <TodoList items={session.todo ?? []} />
      <p role="status" className="t-ui text-vermilion">
        {t('work.live.failed')}{' '}
        {session.reason
          ? reasonText(session.reason, lang)
          : session.stopped_by && t(`work.stopped.${session.stopped_by}`)}{' '}
        <button type="button" className="underline underline-offset-2" onClick={onHow}>
          {t('work.how')}
        </button>
      </p>
    </>
  )
}

/** The work's messages (yours, then the agent's answers with their citations), the running
 *  session's live steps and review, and the message box. */
export function Conversation({
  work,
  sources,
  claims,
  live,
  onCite,
  onHow,
}: {
  work: Work
  sources: Source[]
  claims: Claim[]
  live: { id: string; view: RunView } | null
  onCite: (s: Source) => void
  onHow: (sessionId: string) => void
}) {
  const t = useWorkText()
  const tt = useT()
  const [open, setOpen] = useState<ChatFile>()
  const last = work.sessions[0]
  const todoOf = (id: string | null) => work.sessions.find((s) => s.id === id)?.todo ?? []
  const byId = new Map(sources.map((s) => [s.id, s]))
  const end = useStickToEnd(work.messages.length * 1000 + (live?.view.steps.length ?? 0))
  return (
    <section aria-label={t('work.conversation')} className="flex min-h-0 min-w-0 flex-col">
      <div className="t-fluid relative min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain lg:pr-2">
        {!work.messages.length && !live && <p className="t-note">{t('work.start')}</p>}
        <ol className="divide-y divide-rule">
          {work.messages.map((m) => (
            <li key={m.id} className="py-4">
              {m.role === 'person' ? (
                <>
                  <p className="t-caps mb-1 text-soft">{t('work.you')}</p>
                  <div className="space-y-2 border-l-2 border-ink pl-3">
                    {m.text && <p className="t-ask font-display text-xl italic">{m.text}</p>}
                    <SentFiles
                      start
                      files={m.files ?? []}
                      onOpen={(id) => setOpen(m.files?.find((f) => f.id === id))}
                    />
                  </div>
                </>
              ) : (
                <div className="space-y-3">
                  <TodoList items={todoOf(m.session_id)} folded />
                  <Answer
                    text={m.text}
                    claims={claims.filter((c) => c.session_id === m.session_id)}
                    sources={byId}
                    onCite={onCite}
                    onHow={m.session_id ? () => onHow(m.session_id as string) : undefined}
                  />
                  <MadeFiles
                    files={m.files ?? []}
                    onOpen={(id) => setOpen(m.files?.find((f) => f.id === id))}
                  />
                </div>
              )}
            </li>
          ))}
        </ol>
        {live && <LiveSteps view={live.view} />}
        {!live && last?.status === 'failed' && (
          <Stopped session={last} onHow={() => onHow(last.id)} />
        )}
        <div ref={end} />
      </div>
      <MessageBox workId={work.id} />
      <Modal side open={!!open} label={open?.name ?? ''} onClose={() => setOpen(undefined)}>
        <div className="space-y-3 p-5">
          <button
            type="button"
            className="t-ui ml-auto block hover:text-vermilion"
            onClick={() => setOpen(undefined)}
          >
            {tt('coach.pane.close')}
          </button>
          {open && (
            <>
              <h2 className="t-display-m break-words">{open.name}</h2>
              <FileDetail home={{ work: work.id }} file={open} onGone={() => setOpen(undefined)} />
            </>
          )}
        </div>
      </Modal>
    </section>
  )
}
