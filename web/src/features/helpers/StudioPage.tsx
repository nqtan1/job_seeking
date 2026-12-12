import '@/features/helpers/lib'
import { Plus, Workflow, Zap } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { useT } from '@/i18n'
import { EmptyState } from '@/components/EmptyState'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Page } from '@/components/Page'
import { ListSkeleton } from '@/components/Skeleton'
import { Spinner } from '@/components/Spinner'
import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useMe } from '@/features/settings/api'
import { useAgents, useFlows, useDraftFlow, useInstallJobHunter } from './api'
import { AgentCard, ChatLink, FlowCard, SectionHead } from './cards'
import { useLastRuns } from './lib'
import { ReadyMade } from './ReadyMade'
import { StudioSide } from './StudioSide'

const SHOWN = 6 // cards per grid on the overview; the full lists are one click away
// cards share the column: one card fills it, more wrap into ~18rem columns
const FILL = 'grid gap-4 grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))]'

/** Studio › Overview (ADR 0048): build a flow from a sentence, the flows and agents at a glance,
 *  and whether the tools and accounts they use are ready. */
export function StudioPage() {
  const t = useT()
  return (
    <Page title={t('nav.studio')} description={t('helpers.studio.sub')}>
      <BuildBox />
      <div className="flex flex-wrap items-start gap-6">
        <div className="flex min-w-0 flex-[999_1_34rem] flex-col gap-8">
          <FlowsSection />
          <AgentsSection />
        </div>
        <StudioSide />
      </div>
    </Page>
  )
}

/** "What should run for you?": a sentence becomes a draft flow the person reviews (ADR 0048);
 *  nothing runs or is scheduled by itself. Drafting off: the ready-made job hunter instead. */
function BuildBox() {
  const t = useT()
  const navigate = useNavigate()
  // the sentence becomes a draft flow when drafting is on; else the ready-made job hunter
  const drafting = !!useMe().data?.flow_draft_enabled
  const draft = useDraftFlow()
  const hunter = useInstallJobHunter()
  const install = drafting ? draft : hunter
  const [text, setText] = useState('')
  return (
    <section className="space-y-3 rounded-2xl border bg-linear-to-b from-card to-muted/30 p-5">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault()
          if (text.trim())
            (drafting ? draft.mutateAsync(text.trim()) : hunter.mutateAsync(undefined)).then(
              (f) => navigate(`/automations/${f.id}`),
              () => undefined,
            ) // errors shown below
        }}
      >
        <label htmlFor="build" className="block font-semibold">
          {t('helpers.studio.build')}
        </label>
        <div className="flex flex-wrap gap-2">
          <Input
            id="build"
            value={text}
            maxLength={500}
            aria-describedby="build-hint"
            placeholder={t('helpers.studio.build_placeholder')}
            onChange={(e) => setText(e.target.value)}
            className="h-11 min-w-0 flex-[1_1_20rem]"
          />
          <Button type="submit" className="h-11" disabled={!text.trim() || install.isPending}>
            {install.isPending ? <Spinner /> : <Zap data-icon="inline-start" />}
            {t('helpers.studio.build_go')}
          </Button>
        </div>
        <p id="build-hint" className="text-xs text-muted-foreground">
          {t('helpers.studio.build_hint')}
        </p>
        <ErrorMessage error={install.error} />
      </form>
      <ReadyMade chips />
    </section>
  )
}

function FlowsSection() {
  const t = useT()
  const flows = useFlows()
  const last = useLastRuns()
  const agents = useAgents()
  return (
    <section aria-labelledby="flows-h" className="space-y-3">
      <SectionHead id="flows-h" title={t('nav.flows')}>
        <Link to="/automations" className="text-sm font-medium text-primary hover:underline">
          {t('helpers.studio.all_flows')}
        </Link>
      </SectionHead>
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
      ) : (
        <ul className={FILL}>
          {flows.data.slice(0, SHOWN).map((f) => (
            <FlowCard key={f.id} flow={f} run={last.get(f.id)} agents={agents.data} />
          ))}
        </ul>
      )}
    </section>
  )
}

function AgentsSection() {
  const t = useT()
  const agents = useAgents()
  const newAgent = (
    <Link to="/helpers?new=1" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
      <Plus data-icon="inline-start" />
      {t('helpers.new')}
    </Link>
  )
  return (
    <section aria-labelledby="agents-h" className="space-y-3">
      <SectionHead id="agents-h" title={t('nav.agents')}>
        {newAgent}
      </SectionHead>
      {agents.isPending ? (
        <ListSkeleton rows={2} />
      ) : agents.error ? (
        <ErrorMessage error={agents.error} />
      ) : agents.data.length === 0 ? (
        <EmptyState
          icon={Plus}
          title={t('helpers.empty')}
          description={t('helpers.studio.agents_empty')}
        />
      ) : (
        <>
          <ul className={FILL}>
            {agents.data.slice(0, SHOWN).map((a) => (
              <AgentCard
                key={a.id}
                name={a.name}
                avatar={a.avatar}
                description={a.description}
                tools={a.tools}
                to={`/helpers/${a.id}`}
                footer={<ChatLink to={`/chat?agent=${a.id}`} name={a.name} />}
              />
            ))}
          </ul>
          {agents.data.length > SHOWN && (
            <Link to="/helpers" className="text-sm font-medium text-primary hover:underline">
              {t('helpers.studio.all_agents')}
            </Link>
          )}
        </>
      )}
    </section>
  )
}
