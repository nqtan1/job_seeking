import type { UseQueryResult } from '@tanstack/react-query'
import { cn } from 'cn'
import type { ScopeItem, Source } from './api'
import { HowIGotThis } from './HowIGotThis'
import { ReadTrace } from './ReadTrace'
import { useWorkText } from './messages'
import { Sources } from './Sources'

type View = { pane: string; doc: string; cite: string; page: string }
const TAB =
  't-caps border-b-2 pb-1.5 outline-offset-2 focus-visible:outline-2 focus-visible:outline-vermilion'

/** Beside the conversation: the sources (with the reader) or "How I got this" (a session's
 *  steps). The choice and the open source live in the URL. */
export function SidePane({
  workId,
  sources,
  scope,
  view,
  set,
  session,
  at,
}: {
  workId: string
  sources: UseQueryResult<Source[]>
  scope: ScopeItem[]
  view: View
  set: (patch: Partial<View & { session: string }>) => void
  session: string
  at: string
}) {
  const t = useWorkText()
  const steps = view.pane === 'steps'
  const read = view.pane === 'read'
  const tab = (on: boolean, label: string, pane: string) => (
    <button
      type="button"
      aria-pressed={on}
      onClick={() => set({ pane })}
      className={cn(TAB, on ? 'border-vermilion text-ink' : 'border-transparent text-soft')}
    >
      {label}
    </button>
  )
  return (
    <aside
      id="work-pane"
      aria-label={t('work.pane')}
      className="min-h-0 min-w-0 space-y-4 pane:h-full pane:overflow-y-auto lg:border-l lg:border-rule lg:pl-6"
    >
      <div className="flex gap-4 border-b border-rule">
        {tab(!steps && !read, t('work.sources'), '')}
        {tab(read, t('work.read'), 'read')}
        {tab(steps, t('work.how'), 'steps')}
      </div>
      {steps ? (
        <HowIGotThis sessionId={session} at={at} />
      ) : read ? (
        <ReadTrace
          workId={workId}
          sessionId={session}
          at={at}
          onOpen={(p) =>
            set({
              pane: '',
              doc: p.document_id ?? '',
              cite: p.evidence_id ?? '',
              page: String(p.page ?? ''),
            })
          }
        />
      ) : (
        <Sources
          query={sources}
          trace={{ workId, session, at }}
          scope={scope}
          cite={view.cite}
          doc={view.doc}
          page={Number(view.page) || 0}
          onPick={(s) => set({ doc: s.document_id ?? '', cite: s.id, page: '' })}
        />
      )}
    </aside>
  )
}
