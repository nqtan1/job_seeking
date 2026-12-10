import '@/features/helpers/lib'
import { Ellipsis, Plus } from 'lucide-react'
import { useState } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router'
import { useI18n, useT } from '@/i18n'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Modal } from '@/components/Modal'
import { Page } from '@/components/Page'
import { ConfirmButton } from '@/components/ConfirmButton'
import { ListSkeleton } from '@/components/Skeleton'
import { Spinner } from '@/components/Spinner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useAllRuns, useArchiveFlow, useCreateFlow, useFlows, useSchedules } from './api'
import { ReadyMade } from './ReadyMade'
import { RunStatusBadge, StudioGuide } from './ui'
import { relTime } from '@/lib/time'
import { emptyGraph } from './graph'

// Older links: ?tab=runs moved to Activity; ?tab=accounts|contacts|connections to Accounts.
const MOVED: Record<string, string> = {
  runs: '/activity',
  accounts: '/accounts',
  contacts: '/accounts',
  connections: '/accounts',
}

export function AutomationsPage() {
  const t = useT()
  const [params] = useSearchParams()
  const [naming, setNaming] = useState(false)
  const moved = MOVED[params.get('tab') ?? '']
  if (moved) return <Navigate to={moved} replace />
  return (
    <Page
      title={t('nav.flows')}
      description={t('helpers.sub.flows')}
      actions={
        <Button onClick={() => setNaming(true)}>
          <Plus data-icon="inline-start" />
          {t('helpers.flow.new')}
        </Button>
      }
    >
      <StudioGuide here="flows" />
      <FlowsTab naming={naming} setNaming={setNaming} />
    </Page>
  )
}

type FlowItem = NonNullable<ReturnType<typeof useFlows>['data']>[number]
type LastRun = NonNullable<ReturnType<typeof useAllRuns>['data']>['pages'][number][number]

function FlowRow({
  f,
  run,
  archive,
}: {
  f: FlowItem
  run: LastRun | undefined
  archive: ReturnType<typeof useArchiveFlow>
}) {
  const { t, locale } = useI18n()
  return (
    <li className="flex items-center gap-3 p-3 pl-4">
      <Link
        to={`/automations/${f.id}`}
        className="min-w-0 flex-1 truncate rounded font-medium outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {f.name}
      </Link>
      <NextRun flowId={f.id} />
      {run && (
        <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
          <RunStatusBadge status={run.status} />
          <span className="hidden sm:inline">{relTime(run.created_at, locale)}</span>
        </span>
      )}
      <details className="relative shrink-0">
        <summary
          aria-label={t('helpers.flow.more', { name: f.name })}
          className="grid size-8 cursor-pointer list-none place-items-center rounded-lg text-muted-foreground outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden"
        >
          <Ellipsis className="size-4" aria-hidden />
        </summary>
        <div className="absolute right-0 z-10 mt-1 flex gap-1 rounded-xl border bg-popover p-2 shadow-md">
          <ConfirmButton
            variant="ghost"
            label={t('helpers.archive')}
            confirmLabel={t('helpers.archive_confirm')}
            cancelLabel={t('helpers.cancel')}
            pending={archive.isPending}
            onConfirm={(reset) => archive.mutate(f.id, { onSettled: reset })}
          />
        </div>
      </details>
    </li>
  )
}

function NewFlowModal({ naming, setNaming }: { naming: boolean; setNaming: (v: boolean) => void }) {
  const t = useT()
  const navigate = useNavigate()
  const create = useCreateFlow()
  const [name, setName] = useState('')
  const make = () =>
    create.mutate(
      {
        name: name.trim(),
        description: '',
        graph: emptyGraph('notes', 'result', [
          t('helpers.flow.input_label'),
          t('helpers.node.output'),
        ]),
        note: '',
      },
      { onSuccess: (f) => navigate(`/automations/${f.id}`) },
    )

  return (
    <Modal open={naming} label={t('helpers.flow.new')} onClose={() => setNaming(false)}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (name.trim()) make()
        }}
        className="space-y-4"
      >
        <h2 className="font-semibold">{t('helpers.flow.new')}</h2>
        <Label htmlFor="flow-name" className="sr-only">
          {t('helpers.name')}
        </Label>
        <Input
          id="flow-name"
          autoFocus
          maxLength={80}
          placeholder={t('helpers.name')}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <ErrorMessage error={create.error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => setNaming(false)}>
            {t('helpers.cancel')}
          </Button>
          <Button type="submit" disabled={!name.trim() || create.isPending}>
            {create.isPending && <Spinner />}
            {t('helpers.flow.create')}
          </Button>
        </div>
      </form>
    </Modal>
  )
}

function FlowsTab({ naming, setNaming }: { naming: boolean; setNaming: (v: boolean) => void }) {
  const { t } = useI18n()
  const flows = useFlows()
  const runs = useAllRuns({})
  const archive = useArchiveFlow()
  // Runs come newest first, so the first one seen for a flow is its last run.
  const last = new Map<string, LastRun>()
  for (const r of runs.data?.pages.flat() ?? []) if (!last.has(r.flow_id)) last.set(r.flow_id, r)

  return (
    <div className="space-y-8">
      <ReadyMade />
      <ErrorMessage error={archive.error} />
      {flows.isPending ? (
        <ListSkeleton />
      ) : flows.error ? (
        <ErrorMessage error={flows.error} />
      ) : flows.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('helpers.flow.empty')}</p>
      ) : (
        <ul className="divide-y rounded-2xl border">
          {flows.data.map((f) => (
            <FlowRow key={f.id} f={f} run={last.get(f.id)} archive={archive} />
          ))}
        </ul>
      )}

      <NewFlowModal naming={naming} setNaming={setNaming} />
    </div>
  )
}

/** "next run …" of a flow's soonest active schedule, or nothing. */
// ponytail: one schedules request per flow row; an org-wide schedules endpoint if lists grow long
function NextRun({ flowId }: { flowId: string }) {
  const { t, locale } = useI18n()
  const next = (useSchedules(flowId).data ?? [])
    .filter((s) => s.enabled)
    .map((s) => s.next_run_at)
    .sort()[0]
  if (!next) return null
  return (
    <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">
      {t('helpers.pages.sched.next', { when: relTime(next, locale) })}
    </span>
  )
}
