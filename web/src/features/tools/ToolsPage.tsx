import { Split, SCROLL, Workspace } from '@/components/Workspace'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { Kicker } from '@/components/type/Kicker'
import { Rule } from '@/components/type/Rule'
import { Button } from '@/components/ui/button'
import { useSearchState } from '@/lib/useSearchState'
import { cn } from 'cn'
import { useTools } from '@/lib/tools'
import { useRunChecks } from './api'
import { GooglePanel, TelegramPanel } from './Connections'
import { McpPanel } from './McpServers'
import { ConnectionGrid, ToolGrid } from './ToolCards'
import { ToolPanel } from './ToolPanel'
import { useToolsText } from './messages'

const KEYS = ['tool', 'connect'] as const

/** `/tools` (Daybook): every tool with its level, state and settings, and the outside accounts and
 *  MCP servers they use. The chosen one opens on the right (`?tool=` or `?connect=` in the URL). */
export function ToolsPage() {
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
    <Workspace className="gap-6">
      <header className="flex shrink-0 flex-wrap items-end gap-4">
        <div className="min-w-0 flex-[1_1_20rem]">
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
      <Rule kind="double" className="shrink-0" />
      <Split cols="lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section aria-label={t('tools.index')} className={cn(SCROLL, 'space-y-6 lg:pr-2')}>
          {tools.error ? (
            <ErrorMessage error={tools.error} />
          ) : tools.isPending ? (
            <ListSkeleton />
          ) : list.length === 0 ? (
            <p className="t-note">
              {t('tools.empty')}. {t('tools.empty_hint')}
            </p>
          ) : (
            <ToolGrid tools={list} chosen={s.tool} onOpen={(id) => open({ tool: id })} />
          )}
          <ConnectionGrid chosen={s.connect} onOpen={(id) => open({ connect: id })} />
        </section>
        <div className={cn(SCROLL, 'lg:pr-2', panel && 'max-lg:order-first')}>
          {panel ?? <p className="t-note">{t('tools.pick')}</p>}
        </div>
      </Split>
    </Workspace>
  )
}
