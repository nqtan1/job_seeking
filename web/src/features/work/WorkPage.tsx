import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { Link, useParams } from 'react-router'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { Kicker } from '@/components/type/Kicker'
import { Rule } from '@/components/type/Rule'
import { useRunEvents } from '@/lib/useRunEvents'
import { useSearchState } from '@/lib/useSearchState'
import { useClaims, useSources, useWork } from './api'
import { Conversation } from './Conversation'
import { workKeys } from './keys'
import { useWorkText } from './messages'
import { SidePane } from './SidePane'
import { DaybookGate } from './WorksPage'

const KEYS = ['pane', 'session', 'doc', 'cite'] as const

/** `/work/:id`: the conversation (answers cite their sources, the live session's steps, its
 *  review) and, beside it, the reader on the sources or "How I got this". `?doc=&cite=` opens a
 *  source at its quote; `?pane=steps&session=` shows a session's steps. */
export function WorkPage() {
  return (
    <DaybookGate>
      <Board />
    </DaybookGate>
  )
}

function Board() {
  const t = useWorkText()
  const { id = '' } = useParams()
  const [s, set] = useSearchState(KEYS)
  const work = useWork(id)
  const sources = useSources(id)
  const claims = useClaims(id)
  const latest = work.data?.sessions[0]
  const liveId = latest?.status === 'running' || latest?.status === 'waiting' ? latest.id : null
  const live = useRunEvents('session', liveId)
  const qc = useQueryClient()
  const done = live.steps.filter((x) => x.state !== 'running').length
  useEffect(() => {
    // a finished step may have kept quotes and claims; the end brings the answer (a new message)
    void qc.invalidateQueries({ queryKey: workKeys.sources(id) })
    void qc.invalidateQueries({ queryKey: workKeys.claims(id) })
    if (live.state === 'done' || live.state === 'failed')
      void qc.invalidateQueries({ queryKey: workKeys.work(id) })
  }, [done, live.state, id, qc])
  if (work.error) return <ErrorMessage error={work.error} />
  if (!work.data) return <ListSkeleton />
  return (
    <div className="space-y-6">
      <header>
        <Link
          to="/work"
          className="t-ui text-soft underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-vermilion"
        >
          {t('work.back')}
        </Link>
        <Kicker className="mt-2">{t('work.title')}</Kicker>
        <h1 className="t-display-l break-words">{work.data.title}</h1>
      </header>
      <Rule kind="double" />
      <div className="grid gap-8 lg:grid-cols-2">
        <Conversation
          work={work.data}
          sources={sources.data ?? []}
          claims={claims.data ?? []}
          live={liveId ? { id: liveId, view: live } : null}
          onCite={(src) => set({ pane: '', doc: src.document_id ?? '', cite: src.id })}
          onHow={(session) => set({ pane: 'steps', session })}
        />
        <SidePane
          sources={sources}
          view={s}
          set={set}
          session={s.session || latest?.id || ''}
          at={s.session && s.session !== liveId ? '' : `${done}:${live.state}`}
        />
      </div>
    </div>
  )
}
