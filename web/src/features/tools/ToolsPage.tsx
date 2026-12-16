import { Navigate } from 'react-router'
import { LevelBadge } from '@/components/agent/LevelBadge'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { Kicker } from '@/components/type/Kicker'
import { Rule } from '@/components/type/Rule'
import { Button } from '@/components/ui/button'
import { useMe } from '@/features/settings/api'
import { useT } from '@/i18n'
import { useSearchState } from '@/lib/useSearchState'
import { cn } from 'cn'
import { type Tool, toolText, useTools, useToolsStatus } from '@/lib/tools'
import { useRunChecks, useToolSettings } from './api'
import { GooglePanel, TelegramPanel } from './Connections'
import { McpPanel } from './McpServers'
import { ToolPanel } from './ToolPanel'
import { StateText } from './StateText'
import { needsSettings, toolLevel, toolState } from './lib'
import { useToolsText } from './messages'

const KEYS = ['tool', 'connect'] as const
const ROW =
  'flex min-h-11 w-full items-center gap-3 rounded-(--control-radius) py-1 text-left outline-offset-2 focus-visible:outline-2 focus-visible:outline-vermilion'

/** `/tools` (Daybook): every tool with its level, state and settings, and the outside accounts and
 *  MCP servers they use. The chosen one opens on the right (`?tool=` or `?connect=` in the URL). */
export function ToolsPage() {
  const me = useMe()
  if (me.isPending) return null
  return me.data?.daybook_ui ? <Board /> : <Navigate to="/jobs" replace />
}

function Board() {
  const t = useToolsText()
  const [s, set] = useSearchState(KEYS)
  const tools = useTools()
  const check = useRunChecks()
  const list = (tools.data ?? []).filter((x) => x.pack !== 'core')
  const chosen = list.find((x) => x.id === s.tool)
  const open = (patch: { tool?: string; connect?: string }) =>
    set({ tool: '', connect: '', ...patch })
  const panel = chosen ? (
    <ToolPanel key={chosen.id} tool={chosen} />
  ) : s.connect === 'google' ? (
    <GooglePanel />
  ) : s.connect === 'telegram' ? (
    <TelegramPanel />
  ) : s.connect === 'mcp' ? (
    <McpPanel />
  ) : null
  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end gap-4">
        <div className="min-w-0 flex-1">
          <Kicker>{t('tools.title')}</Kicker>
          <h1 className="t-display-m">{t('tools.title')}</h1>
          <p className="t-note">{t('tools.lead')}</p>
        </div>
        <Button variant="outline" loading={check.isPending} onClick={() => check.mutate()}>
          {t('tools.check_all')}
        </Button>
      </header>
      {check.isSuccess && (
        <p role="status" className="t-ui text-soft">
          {t('tools.checking')}
        </p>
      )}
      <ErrorMessage error={check.error} />
      <Rule kind="double" />
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section aria-label={t('tools.index')} className="min-w-0 space-y-6">
          {tools.error ? (
            <ErrorMessage error={tools.error} />
          ) : tools.isPending ? (
            <ListSkeleton />
          ) : list.length === 0 ? (
            <p className="t-note">
              {t('tools.empty')}. {t('tools.empty_hint')}
            </p>
          ) : (
            <ul className="divide-y divide-rule border-y border-ink">
              {list.map((x) => (
                <li key={x.id}>
                  <ToolRow tool={x} here={x.id === s.tool} onOpen={() => open({ tool: x.id })} />
                </li>
              ))}
            </ul>
          )}
          <section aria-labelledby="tools-connections" className="space-y-1">
            <Kicker>
              <span id="tools-connections">{t('tools.connections')}</span>
            </Kicker>
            <ul className="t-body divide-y divide-rule border-y border-ink">
              {(['google', 'telegram', 'mcp'] as const).map((c) => (
                <li key={c}>
                  <button
                    type="button"
                    aria-current={s.connect === c || undefined}
                    onClick={() => open({ connect: c })}
                    className={cn(ROW, s.connect === c && 'bg-sheet')}
                  >
                    {t(c === 'mcp' ? 'tools.mcp' : `tools.${c}`)}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        </section>
        <div className={cn('min-w-0', panel && 'max-lg:order-first')}>
          {panel ?? <p className="t-note">{t('tools.pick')}</p>}
        </div>
      </div>
    </div>
  )
}

function ToolRow({ tool, here, onOpen }: { tool: Tool; here: boolean; onOpen: () => void }) {
  const tt = useT()
  const settings = useToolSettings(tool.id, needsSettings(tool)).data
  const health = useToolsStatus().data?.tools[tool.id]
  return (
    <button
      type="button"
      aria-current={here || undefined}
      onClick={onOpen}
      className={cn(ROW, here && 'bg-sheet')}
    >
      <span className="min-w-0 flex-1">
        <span className="t-body font-semibold">{toolText(tt, tool.id, 'name')}</span>{' '}
        <LevelBadge level={toolLevel(tool)} />
      </span>
      <StateText state={toolState(health, settings)} />
    </button>
  )
}
