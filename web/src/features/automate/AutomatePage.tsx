import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { SCROLL, Split, Workspace } from '@/components/Workspace'
import { cn } from 'cn'
import { useSearchState } from '@/lib/useSearchState'
import { useTools } from '@/lib/tools'
import { toolMap, useFlow } from './api'
import { FlowList } from './FlowList'
import { useAutomateText } from './messages'
import { StepEditor } from './StepEditor'

/** `/automate` (Daybook): the flows on the left, the chosen one (`?flow=`) as a list of steps. */
export function AutomatePage() {
  const t = useAutomateText()
  const [s, set] = useSearchState(['flow', 'step', 'run'] as const)
  const flow = useFlow(s.flow)
  const tools = useTools()
  return (
    <Workspace>
      <Split cols="lg:grid-cols-[14rem_minmax(0,1fr)]">
        <div className={cn(SCROLL, 'relative space-y-4')}>
          <p className="t-display-m">{t('a.title')}</p>
          <FlowList chosen={s.flow} onPick={(id) => set({ flow: id, step: '', run: '' })} />
        </div>
        <div className={cn(SCROLL, 'relative')}>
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
      </Split>
    </Workspace>
  )
}
