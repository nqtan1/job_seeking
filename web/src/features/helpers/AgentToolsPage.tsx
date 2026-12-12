import { FlaskConical, Play, RefreshCw, TriangleAlert, X } from 'lucide-react'
import { useState } from 'react'
import { type Key, catalogs, useI18n, useT } from '@/i18n'
import { EmptyState } from '@/components/EmptyState'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Modal } from '@/components/Modal'
import { Page } from '@/components/Page'
import { ListSkeleton } from '@/components/Skeleton'
import { Spinner } from '@/components/Spinner'
import { StatusBadge } from '@/components/StatusBadge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useMe } from '@/features/settings/api'
import type { components } from '@/lib/api/schema'
import { relTime } from '@/lib/time'
import { type Tool, toolText, useTools } from '@/features/tools/api'
import { cn } from 'cn'
import { useToolsStatus, useTryTool } from './api'
import { SearchBox } from './cards'
import { SEARCH_FROM, matches } from './lib'
import { LIFT, PANEL } from '@/lib/ui'
import { OutputList } from './EdgeInspector'
import { MAX_INPUT_CHARS } from './graph'
import { toolFields } from './samples'
import { JobSelect, Result, StudioGuide } from './ui'

type T = ReturnType<typeof useT>
type Status = ReturnType<typeof useToolsStatus>
// a link to the Start step in flows: nothing a person types
const HIDDEN = new Set(['start'])
const LONG = new Set(['body', 'text', 'notes'])
const known = (t: T, key: string) => (key in catalogs.en ? t(key as Key) : '')

/** Studio › Tools (ADR 0043): the tools agents can use, whether each one works, and a
 *  side panel to run one for real with what it needs, showing exactly what it gives back. */
export function AgentToolsPage() {
  const t = useT()
  const tools = useTools()
  const status = useToolsStatus()
  const [open, setOpen] = useState<Tool | null>(null)
  const [query, setQuery] = useState('')
  const all = (tools.data ?? []).filter((x) => x.mcp)
  const list = all.filter((x) =>
    matches(query, toolText(t, x.id, 'name'), toolText(t, x.id, 'about')),
  )
  return (
    <Page
      title={t('nav.tools')}
      description={t('helpers.tools.intro')}
      actions={<ServiceStatus status={status} />}
    >
      <StudioGuide here="tools" />
      {all.length > SEARCH_FROM && (
        <SearchBox
          id="tools-q"
          label={t('helpers.search.tools')}
          value={query}
          onChange={setQuery}
        />
      )}
      {tools.isPending ? (
        <ListSkeleton />
      ) : tools.error ? (
        <ErrorMessage error={tools.error} />
      ) : all.length === 0 ? (
        <EmptyState icon={FlaskConical} title={t('helpers.tools.empty')} />
      ) : list.length === 0 ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t('helpers.search.none')}
        </p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {list.map((tool) => (
            <ToolCard
              key={tool.id}
              tool={tool}
              served={status.data?.served}
              health={status.data?.tools[tool.id]}
              onTry={() => setOpen(tool)}
            />
          ))}
        </ul>
      )}
      <Modal
        side
        open={open !== null}
        label={open ? toolText(t, open.id, 'name') : ''}
        onClose={() => setOpen(null)}
      >
        {open && <TryPanel key={open.id} tool={open} onClose={() => setOpen(null)} />}
      </Modal>
    </Page>
  )
}

/** Can agents use the tools: "Ready" or "Down right now"; where they run and how fast is for admins. */
function ServiceStatus({ status }: { status: Status }) {
  const t = useT()
  const admin = useMe().data?.is_admin
  const s = status.data
  return (
    <div className="flex items-center gap-2 text-sm" role="status">
      {admin && <span className="text-muted-foreground">{t('helpers.tools.service')}</span>}
      {status.isFetching ? (
        <Spinner />
      ) : !s ? null : !admin ? (
        <StatusBadge tone={!s.remote || s.ok ? 'success' : 'danger'}>
          {t(!s.remote || s.ok ? 'helpers.tools.ready' : 'helpers.tools.down')}
        </StatusBadge>
      ) : !s.remote ? (
        <StatusBadge>{t('helpers.tools.inprocess')}</StatusBadge>
      ) : s.ok ? (
        <StatusBadge tone="success">{t('helpers.tools.online', { ms: s.latency_ms })}</StatusBadge>
      ) : (
        <StatusBadge tone="danger">{t('helpers.tools.offline')}</StatusBadge>
      )}
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label={t('helpers.tools.check')}
        title={t('helpers.tools.check')}
        disabled={status.isFetching}
        onClick={() => status.refetch()}
      >
        <RefreshCw />
      </Button>
    </div>
  )
}

function Facts({ tool }: { tool: Tool }) {
  const t = useT()
  return (
    <div className="flex flex-wrap gap-1.5">
      {tool.effect === 'read' ? (
        <StatusBadge tone="outline">{t('helpers.tools.reads')}</StatusBadge>
      ) : (
        <StatusBadge tone="warning">{t('helpers.tools.writes')}</StatusBadge>
      )}
      {tool.ai_uses > 0 && <StatusBadge tone="outline">{t('helpers.tools.uses_ai')}</StatusBadge>}
      {tool.needs_job && <StatusBadge tone="outline">{t('helpers.tools.needs_job')}</StatusBadge>}
      {tool.daily_cap !== null && (
        <StatusBadge tone="outline">
          {t('helpers.tools.cap', { count: tool.daily_cap })}
        </StatusBadge>
      )}
    </div>
  )
}

function ToolCard({
  tool,
  served,
  health,
  onTry,
}: {
  tool: Tool
  served: string[] | null | undefined
  health: Parameters<typeof ToolHealth>[0]['health']
  onTry: () => void
}) {
  const t = useT()
  const admin = useMe().data?.is_admin
  const name = toolText(t, tool.id, 'name')
  // only a running service can be missing a tool (an older image than the api)
  const missing = served != null && !served.includes(tool.id)
  return (
    <li className={cn(PANEL, 'flex flex-col gap-3', LIFT)}>
      <div className="space-y-1.5">
        <h2 className="leading-tight font-semibold">{name}</h2>
        {missing ? (
          <StatusBadge tone="danger">
            {t(admin ? 'helpers.tools.not_served' : 'helpers.tools.not_set_up')}
          </StatusBadge>
        ) : (
          <ToolHealth health={health} />
        )}
      </div>
      <p className="line-clamp-3 text-sm text-muted-foreground">{toolText(t, tool.id, 'about')}</p>
      <Facts tool={tool} />
      <div className="mt-auto">
        <Button
          size="sm"
          variant="outline"
          aria-label={t('helpers.tools.try_label', { name })}
          onClick={onTry}
        >
          <FlaskConical data-icon="inline-start" />
          {t('helpers.tools.try')}
        </Button>
      </div>
    </li>
  )
}

function InputField({
  tool,
  name,
  required,
  value,
  onChange,
}: {
  tool: string
  name: string
  required: boolean
  value: string
  onChange: (v: string) => void
}) {
  const t = useT()
  const id = `tool-in-${name}`
  const hint = known(t, `helpers.fixed.${name}.hint`)
  const example = known(t, `helpers.fixed.${name}.example`)
  const props = {
    id,
    value,
    maxLength: MAX_INPUT_CHARS,
    placeholder: example && t('helpers.tools.example', { text: example }),
    'aria-describedby': hint ? `${id}-hint` : undefined,
    onChange: (e: { target: { value: string } }) => onChange(e.target.value),
  }
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>
        {known(t, `helpers.fixed.${tool}.${name}`) || known(t, `helpers.fixed.${name}`) || name}
        {!required && (
          <span className="font-normal text-muted-foreground">
            {' '}
            ({t('helpers.tools.optional')})
          </span>
        )}
      </Label>
      {LONG.has(name) ? <Textarea rows={4} {...props} /> : <Input {...props} />}
      {hint && (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  )
}

function TryPanel({ tool, onClose }: { tool: Tool; onClose: () => void }) {
  const t = useT()
  const admin = useMe().data?.is_admin // timings and where it ran are engineer detail
  const run = useTryTool()
  const [values, setValues] = useState<Record<string, string>>({})
  const [jobId, setJobId] = useState('')
  const inputs = tool.inputs.filter((i) => !HIDDEN.has(i.name))
  const missingText = inputs.some((i) => i.required && !(values[i.name] ?? '').trim())
  const why =
    tool.needs_job && !jobId
      ? t('helpers.ui.try_need_job')
      : missingText
        ? t('helpers.ui.try_need_text')
        : null
  const go = () =>
    run.mutate({
      id: tool.id,
      inputs: Object.fromEntries(
        inputs.filter((i) => (values[i.name] ?? '').trim()).map((i) => [i.name, values[i.name]]),
      ),
      jobId: jobId || null,
    })
  return (
    <div className="flex h-full flex-col">
      <header className="flex items-start gap-3 border-b px-5 py-4">
        <div className="min-w-0 flex-1 space-y-2">
          <h2 className="text-lg font-semibold tracking-tight">{toolText(t, tool.id, 'name')}</h2>
          <p className="text-sm text-muted-foreground">{toolText(t, tool.id, 'about')}</p>
          <Facts tool={tool} />
        </div>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={t('helpers.tools.close')}
          onClick={onClose}
        >
          <X />
        </Button>
      </header>
      <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5">
        <section aria-labelledby="tool-needs" className="space-y-3">
          <h3 id="tool-needs" className="text-sm font-semibold">
            {t('helpers.tools.needs')}
          </h3>
          {inputs.length === 0 && !tool.needs_job && (
            <p className="text-sm text-muted-foreground">{t('helpers.tools.no_inputs')}</p>
          )}
          {inputs.map((i) => (
            <InputField
              key={i.name}
              tool={tool.id}
              name={i.name}
              required={i.required}
              value={values[i.name] ?? ''}
              onChange={(v) => setValues((old) => ({ ...old, [i.name]: v }))}
            />
          ))}
          {tool.needs_job && <JobSelect id="tool-job" value={jobId} onChange={setJobId} />}
        </section>
        {tool.effect !== 'read' && (
          <p className="flex items-start gap-2 rounded-lg bg-warning/10 px-3 py-2 text-sm text-warning">
            <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
            {t('helpers.tools.writes_warn')}
          </p>
        )}
        <div className="space-y-2">
          <Button disabled={!!why || run.isPending} onClick={go}>
            {run.isPending ? <Spinner /> : <Play data-icon="inline-start" />}
            {run.isPending ? t('helpers.running') : t('helpers.run')}
          </Button>
          {why && <p className="text-xs text-muted-foreground">{why}</p>}
        </div>
        <ErrorMessage error={run.error} />
        <section aria-labelledby="tool-gives" aria-live="polite" className="space-y-3">
          <h3 id="tool-gives" className="text-sm font-semibold">
            {run.data ? t('helpers.tools.result') : t('helpers.tools.gives')}
          </h3>
          {run.data ? (
            <div className="overflow-hidden rounded-xl border bg-background">
              <div className="p-4">
                <Result value={run.data.outputs} large />
              </div>
              {admin && (
                <p className="border-t bg-muted/40 px-4 py-2 text-xs text-muted-foreground tabular-nums">
                  {t(run.data.remote ? 'helpers.tools.on_service' : 'helpers.tools.in_app', {
                    ms: run.data.latency_ms,
                  })}
                </p>
              )}
            </div>
          ) : (
            <OutputList fields={toolFields(tool.outputs)} bare />
          )}
        </section>
      </div>
    </div>
  )
}

type Health = components['schemas']['ToolHealthOut']

const TONE = { working: 'success', unavailable: 'danger', untried: 'neutral' } as const
const DOT = { working: 'bg-success', unavailable: 'bg-destructive', untried: 'bg-muted-foreground' }

/** The smallest health sign (flow canvas, "+ Add" menu): a coloured dot named for screen readers. */
export function ToolHealthDot({ health }: { health: Health | undefined }) {
  const t = useT()
  if (!health) return null
  const label = t(`helpers.tools.health.${health.state}`)
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={cn('inline-block size-2 shrink-0 rounded-full', DOT[health.state])}
    />
  )
}

/** Is this tool working (ADR 0043 tool health): a badge, when it last worked or failed, and why
 *  it is down. "Not tried yet" says nothing worth a badge, so it shows nothing; the reason code is
 *  for admins only. `compact` (Studio overview) is one line: the badge, right-aligned. */
export function ToolHealth({ health, compact }: { health: Health | undefined; compact?: boolean }) {
  const t = useT()
  const { locale } = useI18n()
  const admin = useMe().data?.is_admin
  if (!health || health.state === 'untried') return null
  const why = health.reason ?? (health.state === 'unavailable' ? 'failing' : null)
  const times = (['last_ok', 'last_fail'] as const).flatMap((k) => {
    const at = health[k]
    return at ? [{ k, at }] : []
  })
  return (
    <div className={cn('flex flex-wrap items-center gap-x-2 gap-y-1', compact && 'justify-end')}>
      <StatusBadge tone={TONE[health.state]}>
        {t(`helpers.tools.health.${health.state}`)}
      </StatusBadge>
      {!compact && why && health.state === 'unavailable' && (
        <span className="text-xs text-muted-foreground">
          {t(`helpers.tools.why.${why}`)}
          {admin && health.reason && <code className="ml-1">({health.reason})</code>}
        </span>
      )}
      {!compact &&
        times.map(({ k, at }) => (
          <span key={k} className="text-xs text-muted-foreground">
            {t(`helpers.tools.${k}`, { when: relTime(at, locale) })}
          </span>
        ))}
    </div>
  )
}
