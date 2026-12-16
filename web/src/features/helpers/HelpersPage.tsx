import '@/features/helpers/lib'
import { Pencil, Plus } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { cn } from 'cn'
import { useI18n, useT } from '@/i18n'
import { EmptyState } from '@/components/EmptyState'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Modal } from '@/components/Modal'
import { Page } from '@/components/Page'
import { ListSkeleton } from '@/components/Skeleton'
import { ConfirmButton } from '@/components/ConfirmButton'
import { StatusBadge } from '@/components/StatusBadge'
import { Button, buttonVariants } from '@/components/ui/button'
import { useTools } from '@/features/tools/api'
import { useAgents, useArchiveAgent, useCreateAgent } from './api'
import { StudioGuide } from './ui'
import { AgentCard, ChatLink, MoreMenu, SearchBox, SectionHead } from './cards'
import { SEARCH_FROM, matches } from './lib'
import { avatarFromSeed } from '@/components/agent/lib'
import { AvatarChip, Tile } from './ReadyMade'
import type { VersionSpec } from './graph'
import { BLANK_SPEC, PICKS, STARTERS, type Pick, localized, pickSpec } from './starters'

export function HelpersPage() {
  const t = useT()
  // ?new=1 (Studio overview's "New agent") opens the picker straight away
  const [params] = useSearchParams()
  const [picking, setPicking] = useState(params.get('new') === '1')
  return (
    <Page
      title={t('nav.agents')}
      description={t('helpers.sub.agents')}
      actions={
        <Button onClick={() => setPicking(true)}>
          <Plus data-icon="inline-start" />
          {t('helpers.new')}
        </Button>
      }
    >
      <StudioGuide here="agents" />
      <HelpersTab picking={picking} onClose={() => setPicking(false)} />
    </Page>
  )
}

const COACH = avatarFromSeed('coach')
const COACH_TOOLS = ['profile_read', 'job_lookup', 'fit_read', 'web_search'] // backend DEFAULT_TOOLS

function PickModal({
  open,
  onClose,
  pending,
  onPick,
}: {
  open: boolean
  onClose: () => void
  pending: boolean
  onPick: (p: Pick) => void
}) {
  const t = useT()
  return (
    <Modal open={open} label={t('helpers.new')} onClose={onClose}>
      <h2 className="mb-4 text-lg font-semibold">{t('helpers.new')}</h2>
      <div className="grid gap-2 sm:grid-cols-2">
        {PICKS.map((p) => (
          <button
            key={p}
            type="button"
            disabled={pending}
            onClick={() => onPick(p)}
            className="rounded-xl border p-3 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
          >
            <span className="block font-medium">
              {p === 'custom' ? t('helpers.pick.custom_title') : t(`helpers.role.${p}`)}
            </span>
          </button>
        ))}
      </div>
      <Button variant="ghost" size="sm" className="mt-4" onClick={onClose}>
        {t('helpers.cancel')}
      </Button>
    </Modal>
  )
}

type Agent = NonNullable<ReturnType<typeof useAgents>['data']>[number]

function AgentItem({ a, archive }: { a: Agent; archive: ReturnType<typeof useArchiveAgent> }) {
  const t = useT()
  return (
    <AgentCard
      name={a.name}
      avatar={a.avatar}
      description={a.description}
      tools={a.tools}
      badge={
        <StatusBadge tone="outline" className="tabular-nums">
          v{a.current_version}
        </StatusBadge>
      }
      menu={
        <MoreMenu label={t('helpers.flow.more', { name: a.name })}>
          <Link
            to={`/helpers/${a.id}`}
            aria-label={`${t('helpers.edit')}: ${a.name}`}
            className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), 'justify-start')}
          >
            <Pencil data-icon="inline-start" />
            {t('helpers.edit')}
          </Link>
          <ConfirmButton
            variant="ghost"
            className="justify-start"
            label={t('helpers.archive')}
            confirmLabel={t('helpers.archive_confirm')}
            cancelLabel={t('helpers.cancel')}
            pending={archive.isPending}
            onConfirm={(reset) => archive.mutate(a.id, { onSettled: reset })}
          />
        </MoreMenu>
      }
      footer={<ChatLink to={`/chat?agent=${a.id}`} name={a.name} />}
    />
  )
}

function Starters({
  pending,
  start,
}: {
  pending: boolean
  start: (name: string, description: string, spec: VersionSpec) => void
}) {
  const t = useT()
  return (
    <section aria-labelledby="starters-h" className="space-y-3">
      <SectionHead id="starters-h" title={t('helpers.starters')} />
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {STARTERS.map((s) => (
          <Tile
            key={s.id}
            chip={false}
            icon={<AvatarChip seed={s.id} />}
            name={t(s.name)}
            busy={false}
            busyLabel=""
            disabled={pending}
            onUse={() => start(t(s.name), '', localized(s.spec, s.inputLabels, t))}
          />
        ))}
      </ul>
    </section>
  )
}

function HelpersTab({ picking, onClose }: { picking: boolean; onClose: () => void }) {
  const { t } = useI18n()
  const navigate = useNavigate()
  const agents = useAgents()
  const create = useCreateAgent()
  const archive = useArchiveAgent()
  const [query, setQuery] = useState('')

  const start = (name: string, description: string, spec: VersionSpec) =>
    create.mutate(
      { name, description, spec, note: '' },
      { onSuccess: (a) => navigate(`/helpers/${a.id}`) },
    )

  const pick = (p: Pick) =>
    p === 'custom'
      ? start(t('helpers.new_name'), '', localized(BLANK_SPEC, ['helpers.fixed.notes'], t))
      : start(t(`helpers.role.${p}`), '', pickSpec(p))

  const shown = (agents.data ?? []).filter((a) => matches(query, a.name, a.description))
  return (
    <div className="space-y-8">
      <ErrorMessage error={create.error ?? archive.error} />
      <PickModal open={picking} onClose={onClose} pending={create.isPending} onPick={pick} />
      {(agents.data?.length ?? 0) > SEARCH_FROM && (
        <SearchBox
          id="agents-q"
          label={t('helpers.search.agents')}
          value={query}
          onChange={setQuery}
        />
      )}
      <ul aria-label={t('nav.agents')} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {!query && <CoachCard />}
        {shown.map((a) => (
          <AgentItem key={a.id} a={a} archive={archive} />
        ))}
      </ul>
      {agents.isPending ? (
        <ListSkeleton />
      ) : agents.error ? (
        <ErrorMessage error={agents.error} />
      ) : agents.data.length === 0 ? (
        <EmptyState
          icon={Plus}
          title={t('helpers.empty')}
          description={t('helpers.studio.agents_empty')}
        />
      ) : (
        shown.length === 0 && (
          <p role="status" className="text-sm text-muted-foreground">
            {t('helpers.search.none')}
          </p>
        )
      )}

      <Starters pending={create.isPending} start={start} />
    </div>
  )
}

/** The Assistant itself: always there, with the tools it reads in chat. */
function CoachCard() {
  const t = useT()
  const tools = useTools()
  return (
    <AgentCard
      name={t('nav.coach')}
      avatar={COACH}
      tools={(tools.data ?? []).filter((x) => COACH_TOOLS.includes(x.id)).map((x) => x.id)}
      footer={<ChatLink to="/chat" name={t('nav.coach')} />}
    />
  )
}
