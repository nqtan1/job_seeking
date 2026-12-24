import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { ErrorMessage } from '@/components/ErrorMessage'
import { StatusBadge } from '@/components/StatusBadge'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { type Graph, useBuildGraph, useForAgents, useGraph, useIndex } from './api'
import type { ItemTarget } from './ItemMenu'
import { libraryKeys } from './keys'
import { STATES, type State } from './lib'
import { useLibraryText } from './messages'

const TONE = {
  ready: 'success',
  pending: 'info',
  failed: 'danger',
  no_text: 'warning',
  off: 'neutral',
} as const satisfies Record<State, string>

/** A row's place in the index: the person's switch, where the paper stands, and the graph's part. */
export function RowState({ item, graph }: { item: ItemTarget; graph: Graph | undefined }) {
  const t = useLibraryText()
  const agents = useForAgents()
  const state = item.search_state
  if (!state) return <span className="text-soft">{t('library.state.web')}</span>
  const linked = graph && graph.status !== 'off' && graph.status !== 'unavailable'
  return (
    <>
      <div className="flex min-h-9 flex-col items-start justify-center gap-1.5 py-1 @sm:flex-row @sm:items-center @sm:justify-start @sm:gap-2">
        <Switch
          on={state !== 'off'}
          disabled={agents.isPending}
          onChange={(on) => agents.mutate({ document_ids: [item.id], on })}
          aria-label={t('library.state.switch', { title: item.title || t('library.untitled') })}
        />
        <StatusBadge tone={TONE[state]}>{t(`library.state.${state}`)}</StatusBadge>
      </div>
      {state === 'ready' && linked && (
        <p className="t-note pb-1">
          {t(graph.done.includes(item.id) ? 'library.graph.in' : 'library.graph.not_in')}
        </p>
      )}
      <ErrorMessage error={agents.error} />
    </>
  )
}

/** Above the list: how many papers the agents can search; each count shows only those papers. */
export function IndexSummary({ state, onState }: { state: string; onState: (s: string) => void }) {
  const t = useLibraryText()
  const index = useIndex()
  // a paper moved from one count to another: the filtered list and the graph follow
  const client = useQueryClient()
  const seen = useRef<string>(undefined)
  const now = index.data && STATES.map((s) => index.data[s]).join()
  useEffect(() => {
    if (seen.current && now && seen.current !== now) {
      void client.invalidateQueries({ queryKey: ['library', 'list'] })
      void client.invalidateQueries({ queryKey: libraryKeys.graph })
    }
    seen.current = now
  }, [client, now])
  if (index.error) return <ErrorMessage error={index.error} />
  if (!index.data) return null
  const counts = index.data
  const all = STATES.reduce((n, s) => n + counts[s], 0)
  if (!all) return null
  return (
    <section aria-label={t('library.state.title')} className="space-y-2 border-b border-rule pb-3">
      <p className="t-body">{t('library.state.summary', { n: counts.ready, all })}</p>
      <div role="group" aria-label={t('library.state.filter')} className="flex flex-wrap gap-1">
        {STATES.filter((s) => counts[s] || s === state).map((s) => (
          <Button
            key={s}
            size="sm"
            variant={s === state ? 'default' : 'outline'}
            aria-pressed={s === state}
            onClick={() => onState(s === state ? '' : s)}
          >
            {t(`library.state.${s}`)} {counts[s]}
          </Button>
        ))}
      </div>
      <GraphLine />
    </section>
  )
}

function GraphLine() {
  const t = useLibraryText()
  const graph = useGraph()
  const build = useBuildGraph()
  const g = graph.data
  if (graph.error) return <ErrorMessage error={graph.error} />
  if (!g || g.status === 'off' || (g.status !== 'unavailable' && !g.papers)) return null
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <p className="t-note">
        {t(`library.graph.${g.status}`, { n: g.done.length, all: g.papers })}{' '}
        {t('library.graph.what')}
      </p>
      {g.status === 'idle' && (
        <Button
          size="sm"
          variant="outline"
          loading={build.isPending}
          onClick={() => build.mutate(undefined)}
        >
          {t('library.graph.build')}
        </Button>
      )}
      <ErrorMessage error={build.error} />
    </div>
  )
}
