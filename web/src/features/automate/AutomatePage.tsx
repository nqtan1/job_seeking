import { Navigate } from 'react-router'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { Kicker } from '@/components/type/Kicker'
import { Rule } from '@/components/type/Rule'
import { useMe } from '@/features/settings/api'
import { useSearchState } from '@/lib/useSearchState'
import { useTools } from '@/lib/tools'
import { toolMap, useFlow } from './api'
import { FlowList } from './FlowList'
import { useAutomateText } from './messages'
import { StepEditor } from './StepEditor'

/** `/automate` (Daybook): the flows on the left, the chosen one (`?flow=`) as a list of steps.
 *  Without `/me.daybook_ui`, the Studio's flows page. */
export function AutomatePage() {
  const me = useMe()
  if (me.isPending) return null
  return me.data?.daybook_ui ? <Board /> : <Navigate to="/automations" replace />
}

function Board() {
  const t = useAutomateText()
  const [s, set] = useSearchState(['flow', 'step', 'run'] as const)
  const flow = useFlow(s.flow)
  const tools = useTools()
  return (
    <div className="space-y-6">
      <header>
        <Kicker>{t('a.flows')}</Kicker>
        <p className="t-display-l">{t('a.title')}</p>
      </header>
      <Rule kind="double" />
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,4fr)]">
        <FlowList chosen={s.flow} onPick={(id) => set({ flow: id, step: '', run: '' })} />
        <div className="min-w-0">
          {!s.flow ? (
            <p className="t-note">{t('a.pick')}</p>
          ) : flow.error || tools.error ? (
            <ErrorMessage error={flow.error ?? tools.error} />
          ) : !flow.data || !tools.data ? (
            <ListSkeleton />
          ) : (
            <StepEditor
              key={`${flow.data.id}:${flow.data.current_version}`}
              flow={flow.data}
              tools={toolMap(tools.data)}
              list={tools.data}
            />
          )}
        </div>
      </div>
    </div>
  )
}
