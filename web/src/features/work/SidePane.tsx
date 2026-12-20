import type { UseQueryResult } from '@tanstack/react-query'
import { cn } from 'cn'
import type { Source } from './api'
import { HowIGotThis } from './HowIGotThis'
import { useWorkText } from './messages'
import { Sources } from './Sources'

type View = { pane: string; doc: string; cite: string }
const TAB =
  't-caps border-b-2 pb-1.5 outline-offset-2 focus-visible:outline-2 focus-visible:outline-vermilion'

/** Beside the conversation: the sources (with the reader) or "How I got this" (a session's
 *  steps). The choice and the open source live in the URL. */
export function SidePane({
  sources,
  view,
  set,
  session,
  at,
}: {
  sources: UseQueryResult<Source[]>
  view: View
  set: (patch: Partial<View & { session: string }>) => void
  session: string
  at: string
}) {
  const t = useWorkText()
  const steps = view.pane === 'steps'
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
      aria-label={t('work.pane')}
      className="min-w-0 space-y-4 xl:border-l xl:border-rule xl:pl-6"
    >
      <div className="flex gap-6 border-b border-rule">
        {tab(!steps, t('work.sources'), '')}
        {tab(steps, t('work.how'), 'steps')}
      </div>
      {steps ? (
        <HowIGotThis sessionId={session} at={at} />
      ) : (
        <Sources
          query={sources}
          cite={view.cite}
          doc={view.doc}
          onPick={(s) => set({ doc: s.document_id ?? '', cite: s.id })}
        />
      )}
    </aside>
  )
}
