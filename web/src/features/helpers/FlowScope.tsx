import { useScopeNames } from '@/features/library/api'
import { ScopeBar } from '@/features/library/ScopeBar'
import type { Graph } from './graph'

const SEARCH = 'knowledge_search'

/** Where the flow's steps and agents search the library; nothing for a flow that cannot search it. */
export function FlowScope(p: {
  nodes: { type: string; tool?: string }[]
  scope: Graph['scope'] | undefined // a draft kept by an older page has none
  onChange: (scope: string[]) => void
  disabled?: boolean
}) {
  const ids = p.scope ?? []
  const { items, error } = useScopeNames(ids)
  if (!p.nodes.some((n) => n.type === 'agent' || n.tool === SEARCH)) return null
  return (
    <ScopeBar
      scope={items}
      onChange={(scope) => p.onChange(scope.map((s) => s.id))}
      disabled={p.disabled}
      error={error}
    />
  )
}
