import { useQueryClient } from '@tanstack/react-query'
import { cn } from 'cn'
import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { StatusBadge } from '@/components/StatusBadge'
import { Button } from '@/components/ui/button'
import { useRunEvents } from '@/lib/useRunEvents'
import { useSearchState } from '@/lib/useSearchState'
import { useClaims, useSources, useWork } from './api'
import { Conversation } from './Conversation'
import { DeleteWork } from './DeleteWork'
import { wideNow } from './lib'
import { workKeys } from './keys'
import { useWorkText } from './messages'
import { Split, Workspace } from '@/components/Workspace'
import { SessionReview } from './SessionReview'
import { ScopeBar } from './ScopeBar'
import { SidePane } from './SidePane'

const KEYS = ['pane', 'session', 'doc', 'cite', 'page'] as const

/** `/work/:id`: the conversation (answers cite their sources, the live session's steps, its
 *  review) and, beside it, the reader on the sources or "How I got this". `?doc=&cite=` opens a
 *  source at its quote; `?pane=steps&session=` shows a session's steps. */
export function WorkPage() {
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
  const [side, setSide] = useState(wideNow)
  const [copied, setCopied] = useState(false)
  const copy = async (text: string) => {
    await navigator.clipboard?.writeText(text)
    setCopied(true)
  }
  const show = (patch: Parameters<typeof set>[0]) => {
    setSide(true)
    set(patch)
    // on a phone the pane sits under the conversation: bring it into view
    setTimeout(() => document.getElementById('work-pane')?.scrollIntoView?.({ block: 'nearest' }))
  }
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
  const waiting = liveId ? live.steps.findLast((x) => x.review && x.state === 'waiting') : undefined
  const answer = work.data.messages.findLast((m) => m.role !== 'person')?.text
  const status = waiting ? 'waiting' : liveId ? 'running' : latest?.status
  return (
    <Workspace>
      <header className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-rule pb-2">
        <Link
          to="/work"
          className="t-ui text-soft underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-vermilion"
        >
          {t('work.back')}
        </Link>
        <h1 className="t-display-m min-w-0 flex-1 basis-48 break-words">{work.data.title}</h1>
        {status && (
          <StatusBadge tone={waiting ? 'warning' : 'neutral'}>
            {t(`work.st.${status === 'done' ? 'ok' : status}`)}
          </StatusBadge>
        )}
        <div className="flex flex-wrap gap-2">
          {latest && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => set({ pane: 'steps', session: latest.id })}
            >
              {t('work.how')}
            </Button>
          )}
          {answer && (
            <Button variant="outline" size="sm" onClick={() => void copy(answer)}>
              {copied ? t('work.copied') : t('work.copy')}
            </Button>
          )}
          <Button variant="ghost" size="sm" aria-expanded={side} onClick={() => setSide(!side)}>
            {side ? t('work.hide_pane') : t('work.show_pane')}
          </Button>
          <DeleteWork id={id} />
        </div>
      </header>
      <ScopeBar work={work.data} onOpen={(doc) => show({ pane: '', doc, cite: '', page: '' })} />
      {waiting && liveId && (
        <SessionReview key={waiting.id} sessionId={liveId} stepId={waiting.id} />
      )}
      <Split cols={cn(side && 'lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]')}>
        <Conversation
          work={work.data}
          sources={sources.data ?? []}
          claims={claims.data ?? []}
          live={liveId ? { id: liveId, view: live } : null}
          onCite={(src) => show({ pane: '', doc: src.document_id ?? '', cite: src.id, page: '' })}
          onHow={(session) => show({ pane: 'steps', session })}
        />
        {side && (
          <SidePane
            workId={id}
            sources={sources}
            scope={work.data.scope}
            view={s}
            set={set}
            session={s.session || latest?.id || ''}
            at={s.session && s.session !== liveId ? '' : `${done}:${live.state}`}
          />
        )}
      </Split>
    </Workspace>
  )
}
