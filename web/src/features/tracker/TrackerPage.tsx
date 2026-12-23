import { ClipboardList, Kanban, Plus, Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { cn } from 'cn'
import { useT } from '@/i18n'
import { EmptyState } from '@/components/EmptyState'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Page } from '@/components/Page'
import { Skeleton } from '@/components/Skeleton'
import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Panel } from '@/components/Panel'
import { useApplications, useChangeStatus, type Status } from './api'
import { ApplicationDrawer } from './ApplicationDrawer'
import { ApplicationForm } from './ApplicationForm'
import { needsAttention } from './attention'
import { Board } from './Board'
import { AttentionPanel, Funnel } from './Insights'

/** Narrows the board to the applications whose company, role or place match. */
function Filter({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const t = useT()
  return (
    <div className="relative w-full sm:w-80">
      <Search
        className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden
      />
      <Input
        className="pl-8"
        type="search"
        aria-label={t('tracker.filter')}
        placeholder={t('tracker.filter')}
        maxLength={100}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  )
}

function LoadingBoard() {
  const t = useT()
  return (
    <div role="status" aria-label={t('tracker.loading')} className="flex gap-3 overflow-hidden">
      {[0, 1, 2].map((i) => (
        <div key={i} className="w-full space-y-2 md:w-72 md:shrink-0">
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      ))}
    </div>
  )
}

export function TrackerPage() {
  const t = useT()
  const apps = useApplications()
  const change = useChangeStatus()
  const [adding, setAdding] = useState(false)
  const [openId, setOpenId] = useState<string>()
  const attention = useMemo(
    () => new Map(needsAttention(apps.data ?? []).map((a) => [a.app.id, a])),
    [apps.data],
  )
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const shown = (apps.data ?? []).filter((a) =>
    [a.company_name, a.job_title, a.location].some((v) => v?.toLowerCase().includes(q)),
  )
  const open = apps.data?.find((a) => a.id === openId)
  // Dropping a card on a column is the same call as the move buttons; the server still
  // decides which moves are allowed (`next_statuses`).
  const drop = (status: Status, id: string) => {
    const app = apps.data?.find((a) => a.id === id)
    if (app && app.status !== status && app.next_statuses.includes(status))
      change.mutate({ id, status })
  }
  return (
    <Page
      title={t('tracker.title')}
      description={t('tracker.description')}
      actions={
        <>
          <Link
            to="/tracker/proof"
            title={t('tracker.proof.description')}
            className={buttonVariants({ variant: 'ghost' })}
          >
            <ClipboardList data-icon="inline-start" aria-hidden />
            {t('tracker.proof_link')}
          </Link>
          <Button aria-expanded={adding} onClick={() => setAdding(!adding)}>
            <Plus /> {t('tracker.track')}
          </Button>
        </>
      }
    >
      {adding && (
        <Panel title={t('tracker.track')}>
          <ApplicationForm onDone={() => setAdding(false)} />
        </Panel>
      )}
      {/* what needs the person in a column of its own; on a phone it comes first */}
      <div
        className={cn(
          attention.size > 0 &&
            'grid gap-4 lg:grid-cols-[17rem_minmax(0,1fr)] lg:items-start lg:gap-6',
        )}
      >
        {apps.data && <AttentionPanel apps={apps.data} />}
        <div className="min-w-0 space-y-4">
          <Funnel />
          {apps.isPending && <LoadingBoard />}
          {apps.isError && <ErrorMessage error={apps.error} />}
          {change.isError && <ErrorMessage error={change.error} />}
          {apps.data?.length === 0 && (
            <EmptyState
              icon={Kanban}
              title={t('tracker.empty.title')}
              description={t('tracker.empty.description')}
              action={
                !adding && (
                  <Button onClick={() => setAdding(true)}>
                    <Plus /> {t('tracker.track')}
                  </Button>
                )
              }
            />
          )}
          {apps.data && apps.data.length > 0 && (
            <>
              <Filter value={query} onChange={setQuery} />
              {shown.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('tracker.filter_none')}</p>
              ) : (
                <Board apps={shown} attention={attention} onOpen={setOpenId} onDrop={drop} />
              )}
            </>
          )}
        </div>
      </div>
      {open && <ApplicationDrawer key={open.id} app={open} onClose={() => setOpenId(undefined)} />}
    </Page>
  )
}
