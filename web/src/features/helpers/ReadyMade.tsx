import '@/features/helpers/lib'
import { Search, Sparkles, Tag, Target } from 'lucide-react'
import { type ReactNode, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { cn } from 'cn'
import { useI18n, useT } from '@/i18n'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Spinner } from '@/components/Spinner'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/Modal'
import { Page } from '@/components/Page'
import { useTools } from '@/lib/tools'
import {
  useAgents,
  useCreateAgent,
  useCreateFlow,
  type AgentDetail,
  useInstallJobHunter,
} from './api'
import { AgentAvatar } from '@/components/agent/AgentAvatar'
import { LIFT, PANEL } from '@/lib/ui'
import { PALETTES, avatarFromSeed } from '@/components/agent/lib'
import { MAX_HELPERS } from './graph'
import { WatchPrice } from './WatchPrice'
import {
  BEST_BUY,
  STARTERS,
  TEMPLATES,
  type Template,
  localized,
  researchGraph,
  templateGraph,
} from './starters'

/** A template's face: one avatar in a tinted chip, the same size for every card. */
function AvatarChip({ seed }: { seed: string }) {
  const av = avatarFromSeed(seed)
  const c = PALETTES[av.palette % PALETTES.length]?.accent ?? PALETTES[0].accent
  return (
    <span
      aria-hidden
      className="grid size-10 shrink-0 place-items-center rounded-xl"
      style={{ background: `color-mix(in oklab, ${c} 14%, transparent)` }}
    >
      <AgentAvatar spec={av} size={30} />
    </span>
  )
}

/** The ready-made job hunter: type a search as a sentence and it prepares each new offer. */
function JobHunterTile() {
  const { t } = useI18n()
  const navigate = useNavigate()
  const install = useInstallJobHunter()
  return (
    <Tile
      icon={
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
          <Target className="size-5" aria-hidden />
        </span>
      }
      name={t('helpers.hunter.title')}
      busy={install.isPending}
      busyLabel={t('app.loading')}
      disabled={install.isPending}
      onUse={() =>
        install.mutate(undefined, { onSuccess: (f) => navigate(`/automations/${f.id}`) })
      }
    >
      <ErrorMessage error={install.error} />
    </Tile>
  )
}

/** Research a question, review the report, keep what you approved: no agent to create. */
function ResearchTile() {
  const t = useT()
  const navigate = useNavigate()
  const create = useCreateFlow()
  const name = t('helpers.pages.tpl.research.name')
  return (
    <Tile
      icon={
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
          <Search className="size-5" aria-hidden />
        </span>
      }
      name={name}
      busy={create.isPending}
      busyLabel={t('app.loading')}
      disabled={create.isPending}
      onUse={() =>
        create.mutate(
          { name, description: '', graph: researchGraph(t), note: '' },
          { onSuccess: (f) => navigate(`/automations/${f.id}`) },
        )
      }
    >
      <ErrorMessage error={create.error} />
    </Tile>
  )
}

/** Watch a price: a small form here, then an ordinary flow that runs every day. */
function WatchTile() {
  const t = useT()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const name = t('helpers.pages.tpl.shop.watch')
  return (
    <Tile
      icon={
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
          <Tag className="size-5" aria-hidden />
        </span>
      }
      name={name}
      busy={false}
      busyLabel=""
      disabled={false}
      onUse={() => setOpen(true)}
    >
      <Modal open={open} label={name} onClose={() => setOpen(false)}>
        <div className="space-y-4 p-4 sm:p-6">
          <h2 className="t-display-m">{name}</h2>
          <WatchPrice onMade={(id) => navigate(`/automations/${id}`)} />
          <Button type="button" variant="outline" onClick={() => setOpen(false)}>
            {t('helpers.cancel')}
          </Button>
        </div>
      </Modal>
    </Tile>
  )
}

/** One compact tile: name and one button. */
function Tile({
  icon,
  name,
  busy,
  busyLabel,
  disabled,
  onUse,
  children,
}: {
  icon: ReactNode
  name: string
  busy: boolean
  busyLabel: string
  disabled: boolean
  onUse: () => void
  children?: ReactNode
}) {
  const { t } = useI18n()
  return (
    <li className={cn(PANEL, 'flex flex-col gap-3 p-4', LIFT)}>
      <div className="flex items-center gap-3">
        {icon}
        <p className="min-w-0 leading-snug font-semibold">{name}</p>
      </div>
      <Button
        variant="outline"
        size="sm"
        className="mt-auto self-start"
        disabled={disabled}
        aria-label={`${t('helpers.use_starter')}: ${name}`}
        onClick={onUse}
      >
        {busy ? <Spinner /> : <Sparkles data-icon="inline-start" />}
        {busy ? busyLabel : t('helpers.use_starter')}
      </Button>
      {children}
    </li>
  )
}

type BuildError = { id: string; cause?: unknown; cap?: number; partial?: boolean }

function useBuildTemplate() {
  const { t } = useI18n()
  const navigate = useNavigate()
  const agents = useAgents()
  const createAgent = useCreateAgent()
  const createFlow = useCreateFlow()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<BuildError | null>(null)
  const made = useRef(new Map<string, AgentDetail[]>())

  const build = async (tpl: Template) => {
    const have = made.current.get(tpl.id) ?? []
    const need = tpl.helpers.length - have.length
    if (agents.data && agents.data.length + need > MAX_HELPERS) {
      setError({ id: tpl.id, cap: need })
      return
    }
    setBusy(tpl.id)
    setError(null)
    try {
      for (const sid of tpl.helpers.slice(have.length)) {
        const s = STARTERS.find((x) => x.id === sid)!
        have.push(
          await createAgent.mutateAsync({
            name: t(s.name),
            description: '',
            spec: localized(s.spec, s.inputLabels, t),
            note: '',
          }),
        )
        made.current.set(tpl.id, have)
      }
      const flow = await createFlow.mutateAsync({
        name: t(tpl.name),
        description: '',
        graph: templateGraph(
          tpl,
          have.map((a) => ({ agent_id: a.id, agent_version_id: a.version_id })),
          t,
        ),
        note: '',
      })
      made.current.delete(tpl.id)
      navigate(`/automations/${flow.id}`)
    } catch (cause) {
      setError({ id: tpl.id, cause, partial: made.current.has(tpl.id) })
    } finally {
      setBusy(null)
    }
  }

  return { busy, error, build }
}

function TemplateError({ error }: { error: BuildError }) {
  const t = useT()
  return error.cap ? (
    <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
      {t('helpers.pages.tpl.cap', { max: MAX_HELPERS, count: error.cap })}
    </p>
  ) : (
    <div className="space-y-2">
      {error.partial && (
        <p className="text-sm text-muted-foreground">{t('helpers.pages.tpl.partial')}</p>
      )}
      <ErrorMessage error={error.cause} />
    </div>
  )
}

/** `/automate/ready-made`: one click builds a template flow (and its agents) and opens it in the
 *  full editor. Automate links here. */
export function ReadyMadePage() {
  const { t } = useI18n()
  const { busy, error, build } = useBuildTemplate()
  const shops = !!useTools().data?.some((x) => x.id === 'product_search')
  return (
    <Page title={t('helpers.pages.tpl.title')} back={{ to: '/automate', label: t('nav.flows') }}>
      <ul
        aria-label={t('helpers.pages.tpl.title')}
        className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
      >
        <ResearchTile />
        <JobHunterTile />
        {shops && <WatchTile />}
        {[...(shops ? [BEST_BUY] : []), ...TEMPLATES].map((tpl) => (
          <Tile
            key={tpl.id}
            icon={<AvatarChip seed={tpl.helpers[0]} />}
            name={t(tpl.name)}
            busy={busy === tpl.id}
            busyLabel={t('app.loading')}
            disabled={busy !== null}
            onUse={() => build(tpl)}
          >
            {error?.id === tpl.id && <TemplateError error={error} />}
          </Tile>
        ))}
      </ul>
    </Page>
  )
}
