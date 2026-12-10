import { Mail, Send } from 'lucide-react'
import { Link } from 'react-router'
import { useT } from '@/i18n'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { StatusBadge } from '@/components/StatusBadge'
import { buttonVariants } from '@/components/ui/button'
import { cn } from 'cn'
import { toolText, useTools } from '@/features/tools/api'
import { ToolHealth } from './AgentToolsPage'
import { useConnections, useContacts, useToolsStatus } from './api'

const PANEL = 'space-y-3 rounded-2xl border bg-card p-4 shadow-xs'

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
  return (
    <section aria-labelledby="tools-h" className={PANEL}>
      <div className="flex items-center justify-between gap-2">
        <h2 id="tools-h" className="font-semibold">
          <Link to="/agent-tools" className="hover:underline">
            {t('nav.tools')}
          </Link>
        </h2>
        {status.data && list.length > 0 && (
          <StatusBadge tone={ok === list.length ? 'success' : 'warning'}>
            {t('helpers.studio.tools_ok', { ok, total: list.length })}
          </StatusBadge>
        )}
      </div>
      {tools.isPending ? (
        <ListSkeleton rows={2} />
      ) : tools.error ? (
        <ErrorMessage error={tools.error} />
      ) : (
        <ul className="divide-y">
          {list.map((x) => (
            <li key={x.id} className="flex items-center justify-between gap-3 py-2.5">
              <span className="min-w-0 truncate text-sm font-medium">
                {toolText(t, x.id, 'name')}
              </span>
              <ToolHealth health={health[x.id]} compact />
            </li>
          ))}
        </ul>
      )}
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
    <section aria-labelledby="acc-h" className={PANEL}>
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
