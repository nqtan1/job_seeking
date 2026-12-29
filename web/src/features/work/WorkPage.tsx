import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { StatusBadge } from '@/components/StatusBadge'
import { Button, buttonVariants } from '@/components/ui/button'
import { useMe } from '@/lib/me'
import { useRunEvents } from '@/lib/useRunEvents'
import { useSearchState } from '@/lib/useSearchState'
import { useClaims, useSetScope, useSources, useWork, type Work } from './api'
import { Conversation } from './Conversation'
import { DeleteWork } from './DeleteWork'
import { wideNow } from './lib'
import { workKeys } from './keys'
import { useWorkText } from './messages'
import { repeatDraft } from './repeat'
import { Splitter } from '@/components/Splitter'
import { Workspace } from '@/components/Workspace'
import { ScopeBar } from '@/features/library/ScopeBar'
import { SessionReview } from './SessionReview'
import { SidePane } from './SidePane'

const KEYS = ['pane', 'session', 'doc', 'cite', 'page'] as const

/** The work's title and state, and what can be done with it. */
function Header({
  work,
  waiting,
  side,
  setSide,
  onHow,
}: {
  work: Work
  /** A step waits for the person's review. */
  waiting: boolean
  side: boolean
  setSide: (on: boolean) => void
  onHow: (sessionId: string) => void
}) {
  const t = useWorkText()
  const chief = !!useMe().data?.chief_enabled // only its chat can plan a flow
  const [copied, setCopied] = useState(false)
  const copy = async (text: string) => {
    await navigator.clipboard?.writeText(text)
    setCopied(true)
  }
  const latest = work.sessions[0]
  const answer = work.messages.findLast((m) => m.role !== 'person')?.text
  const stopped = latest?.reason === 'stopped' ? 'stopped' : latest?.status
  const status = waiting ? 'waiting' : stopped
  return (
    <header className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-rule pb-2">
      <Link
        to="/work"
        className="t-ui text-soft underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-vermilion"
      >
        {t('work.back')}
      </Link>
      <h1 className="t-display-m min-w-0 flex-1 basis-48 break-words">{work.title}</h1>
      {status && (
        <StatusBadge tone={waiting ? 'warning' : 'neutral'}>
          {t(`work.st.${status === 'done' ? 'ok' : status}`)}
        </StatusBadge>
      )}
      <div className="flex flex-wrap gap-2">
        {latest && (
          <Button variant="outline" size="sm" onClick={() => onHow(latest.id)}>
            {t('work.how')}
          </Button>
        )}
        {answer && (
          <Button variant="outline" size="sm" onClick={() => void copy(answer)}>
            {copied ? t('work.copied') : t('work.copy')}
          </Button>
        )}
        {chief && answer && latest?.status === 'done' && (
          <Link
            to="/chat"
            state={{ draft: repeatDraft(work, t) }}
            className={buttonVariants({ variant: 'outline', size: 'sm' })}
          >
            {t('work.repeat')}
          </Link>
        )}
        <Button variant="ghost" size="sm" aria-expanded={side} onClick={() => setSide(!side)}>
          {side ? t('work.hide_pane') : t('work.show_pane')}
        </Button>
        <DeleteWork id={work.id} />
      </div>
    </header>
  )
}

/** `/work/:id`: the conversation (answers cite their sources, the live session's steps, its
 *  review) and, beside it, the reader on the sources or "How I got this". `?doc=&cite=` opens a
 *  source at its quote; `?pane=steps&session=` shows a session's steps. */
export function WorkPage() {
  const t = useWorkText()
  const { id = '' } = useParams()
  const [s, set] = useSearchState(KEYS)
  const work = useWork(id)
  const setScope = useSetScope(id)
  const sources = useSources(id)
  const claims = useClaims(id)
  const latest = work.data?.sessions[0]
  const liveId = latest?.status === 'running' || latest?.status === 'waiting' ? latest.id : null
  const live = useRunEvents('session', liveId)
  const qc = useQueryClient()
  const [side, setSide] = useState(wideNow)
  const show = (patch: Parameters<typeof set>[0]) => {
    setSide(true)
    set(patch)
  }
  const done = live.steps.filter((x) => x.state !== 'running').length
  // read step by step (no stream), a failed row may be the session's end: ask again at each read
  const doubt = live.state === 'running' && live.error ? live : null
  useEffect(() => {
    if (doubt) void qc.invalidateQueries({ queryKey: workKeys.work(id) })
  }, [doubt, id, qc])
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
  return (
    <Workspace className="h-full max-md:gap-2">
      <Header
        work={work.data}
        waiting={!!waiting}
        side={side}
        setSide={setSide}
        onHow={(session) => show({ pane: 'steps', session })}
      />
      <ScopeBar
        scope={work.data.scope}
        onChange={setScope.mutate}
        error={setScope.error}
        note={t('work.scope_note')}
        onOpen={(doc) => show({ pane: '', doc, cite: '', page: '' })}
      />
      {waiting && liveId && (
        <SessionReview key={waiting.id} sessionId={liveId} stepId={waiting.id} />
      )}
      <Splitter
        name="work"
        fill
        label={t('work.resize')}
        first={60}
        left={
          <Conversation
            work={work.data}
            sources={sources.data ?? []}
            claims={claims.data ?? []}
            live={liveId ? { id: liveId, view: live } : null}
            onCite={(src) => show({ pane: '', doc: src.document_id ?? '', cite: src.id, page: '' })}
            onHow={(session) => show({ pane: 'steps', session })}
          />
        }
        right={
          side && (
            <SidePane
              workId={id}
              sources={sources}
              scope={work.data.scope}
              view={s}
              set={set}
              session={s.session || latest?.id || ''}
              at={s.session && s.session !== liveId ? '' : `${done}:${live.state}`}
            />
          )
        }
      />
    </Workspace>
  )
}
