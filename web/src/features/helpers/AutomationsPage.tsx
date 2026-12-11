import '@/features/helpers/lib'
import { Ellipsis, Plus, Workflow } from 'lucide-react'
import { useState } from 'react'
import { Navigate, useNavigate, useSearchParams } from 'react-router'
import { useI18n, useT } from '@/i18n'
import { EmptyState } from '@/components/EmptyState'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Modal } from '@/components/Modal'
import { Page } from '@/components/Page'
import { ConfirmButton } from '@/components/ConfirmButton'
import { ListSkeleton } from '@/components/Skeleton'
import { Spinner } from '@/components/Spinner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useAgents, useArchiveFlow, useCreateFlow, useFlows } from './api'
import { FlowCard, SearchBox, SectionHead } from './cards'
import { SEARCH_FROM, matches, useLastRuns } from './lib'
import { ReadyMade } from './ReadyMade'
import { StudioGuide } from './ui'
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

/** Rarely used actions of a flow, out of the way: Archive. */
function FlowMenu({ f, archive }: { f: FlowItem; archive: ReturnType<typeof useArchiveFlow> }) {
  const t = useT()
  return (
    <details className="relative">
      <summary
        aria-label={t('helpers.flow.more', { name: f.name })}
        className="grid size-8 cursor-pointer list-none place-items-center rounded-lg text-muted-foreground outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:size-11 [&::-webkit-details-marker]:hidden"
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
  const agents = useAgents()
  const last = useLastRuns()
  const archive = useArchiveFlow()
  const [query, setQuery] = useState('')
  const shown = (flows.data ?? []).filter((f) => matches(query, f.name))

  return (
    <div className="space-y-8">
      <ReadyMade />
      <section aria-labelledby="flows-h" className="space-y-3">
        <SectionHead id="flows-h" title={t('helpers.flow.yours')}>
          {(flows.data?.length ?? 0) > SEARCH_FROM && (
            <SearchBox
              id="flows-q"
              label={t('helpers.search.flows')}
              value={query}
              onChange={setQuery}
            />
          )}
        </SectionHead>
        <ErrorMessage error={archive.error} />
        {flows.isPending ? (
          <ListSkeleton rows={2} />
        ) : flows.error ? (
          <ErrorMessage error={flows.error} />
        ) : flows.data.length === 0 ? (
          <EmptyState
            icon={Workflow}
            title={t('helpers.flow.empty')}
            description={t('helpers.studio.flows_empty')}
          />
        ) : shown.length === 0 ? (
          <p role="status" className="text-sm text-muted-foreground">
            {t('helpers.search.none')}
          </p>
        ) : (
          <ul aria-labelledby="flows-h" className="grid gap-4 md:grid-cols-2">
            {shown.map((f) => (
              <FlowCard
                key={f.id}
                flow={f}
                run={last.get(f.id)}
                agents={agents.data}
                menu={<FlowMenu f={f} archive={archive} />}
              />
            ))}
          </ul>
        )}
      </section>

      <NewFlowModal naming={naming} setNaming={setNaming} />
    </div>
  )
}
