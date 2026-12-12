import { Mail, Send } from 'lucide-react'
import { Link } from 'react-router'
import { useT } from '@/i18n'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { StatusBadge } from '@/components/StatusBadge'
import { buttonVariants } from '@/components/ui/button'
import { cn } from 'cn'
import { toolText, useTools } from '@/features/tools/api'
import { PANEL } from '@/lib/ui'
import { ToolHealth } from './AgentToolsPage'
import { useConnections, useContacts, useToolsStatus } from './api'

/** Studio overview side panel: are the tools working, and where can flows send. */
export function StudioSide() {
  return (
    <aside className="flex min-w-0 flex-[1_1_18rem] flex-col gap-4">
      <ToolsPanel />
      <AccountsPanel />
    </aside>
  )
}

function ToolsPanel() {
  const t = useT()
  const tools = useTools()
  const status = useToolsStatus()
  const list = (tools.data ?? []).filter((x) => x.mcp)
  const health = status.data?.tools ?? {}
  const ok = list.filter((x) => health[x.id]?.state === 'working').length
  const down = list.some((x) => health[x.id]?.state === 'unavailable')
  // a new user has tried nothing: say it once, and list only tools with something to tell
  const tried = list.filter((x) => (health[x.id]?.state ?? 'untried') !== 'untried')
  return (
    <section aria-labelledby="tools-h" className={cn(PANEL, 'space-y-3')}>
      <div className="flex items-center justify-between gap-2">
        <h2 id="tools-h" className="font-semibold">
          {t('nav.tools')}
        </h2>
        {status.data && list.length > 0 && (
          <StatusBadge tone={down ? 'warning' : ok === list.length ? 'success' : 'outline'}>
            {tried.length === 0
              ? t('helpers.tools.health.untried')
              : t('helpers.studio.tools_ok', { ok, total: list.length })}
          </StatusBadge>
        )}
      </div>
      {tools.isPending ? (
        <ListSkeleton rows={2} />
      ) : tools.error ? (
        <ErrorMessage error={tools.error} />
      ) : tried.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t('helpers.studio.tools_quiet', { total: list.length })}
        </p>
      ) : (
        <ul className="divide-y">
          {tried.map((x) => (
            <li key={x.id} className="flex items-center justify-between gap-3 py-2.5">
              <span className="min-w-0 truncate text-sm font-medium">
                {toolText(t, x.id, 'name')}
              </span>
              <ToolHealth health={health[x.id]} compact />
            </li>
          ))}
        </ul>
      )}
      <Link to="/agent-tools" className={cn(buttonVariants({ variant: 'outline' }), 'w-full')}>
        {t('helpers.studio.all_tools')}
      </Link>
    </section>
  )
}

function AccountsPanel() {
  const t = useT()
  const connections = useConnections()
  const contacts = useContacts()
  const telegram =
    connections.data?.items.find((c) => c.provider === 'telegram')?.status === 'active'
  return (
    <section aria-labelledby="acc-h" className={cn(PANEL, 'space-y-3')}>
      <h2 id="acc-h" className="font-semibold">
        {t('nav.accounts')}
      </h2>
      {connections.isPending || contacts.isPending ? (
        <ListSkeleton rows={2} />
      ) : (
        <ul className="space-y-2 text-sm">
          <li className={cn('flex items-center gap-2', !telegram && 'text-muted-foreground')}>
            <Send aria-hidden className={cn('size-4', telegram && 'text-success')} />
            {t(telegram ? 'helpers.studio.telegram_on' : 'helpers.studio.telegram_off')}
          </li>
          <li className="flex items-center gap-2 text-muted-foreground">
            <Mail aria-hidden className="size-4" />
            {t('helpers.studio.contacts', { count: contacts.data?.length ?? 0 })}
          </li>
        </ul>
      )}
      <ErrorMessage error={connections.error ?? contacts.error} />
      <Link to="/accounts" className={cn(buttonVariants({ variant: 'outline' }), 'w-full')}>
        {t('helpers.studio.manage')}
      </Link>
    </section>
  )
}
