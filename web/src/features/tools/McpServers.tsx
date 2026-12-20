import { useState, type FormEvent } from 'react'
import { LevelBadge } from '@/components/agent/LevelBadge'
import type { Level } from '@/components/agent/lib'
import { ConfirmButton } from '@/components/ConfirmButton'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { Kicker } from '@/components/type/Kicker'
import { Rule } from '@/components/type/Rule'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/lib/toast'
import {
  type McpServer,
  useAddMcpServer,
  useApproveMcpTool,
  useMcpServers,
  useRemoveMcpServer,
  useToolChecks,
} from './api'
import { mcpState } from './lib'
import { useToolsText } from './messages'
import { ReasonError, ReasonLine, StateText } from './StateText'

/** The person's MCP servers: each one's tools with level, state and approval, then the add form. */
export function McpPanel() {
  const t = useToolsText()
  const servers = useMcpServers()
  return (
    <article aria-labelledby="mcp-title" className="space-y-3">
      <Kicker>{t('tools.connections')}</Kicker>
      <h2 id="mcp-title" className="t-display-m">
        {t('tools.mcp')}
      </h2>
      <p className="t-body">{t('tools.mcp_lead')}</p>
      <Rule kind="ink" />
      {servers.error ? (
        <ErrorMessage error={servers.error} />
      ) : servers.isPending ? (
        <ListSkeleton rows={2} />
      ) : servers.data.length === 0 ? (
        <p className="t-note">{t('tools.mcp_empty')}</p>
      ) : (
        <ul className="space-y-6">
          {servers.data.map((s) => (
            <li key={s.id}>
              <Server server={s} />
            </li>
          ))}
        </ul>
      )}
      <AddServer />
    </article>
  )
}

function Server({ server }: { server: McpServer }) {
  const t = useToolsText()
  const checks = useToolChecks().data ?? []
  const approve = useApproveMcpTool()
  const remove = useRemoveMcpServer()
  return (
    <section aria-label={server.name} className="space-y-2">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h3 className="t-body min-w-0 flex-1 font-semibold">{server.name}</h3>
        <ConfirmButton
          variant="ghost"
          label={t('tools.mcp_remove')}
          confirmLabel={t('tools.mcp_remove_confirm')}
          cancelLabel={t('tools.cancel')}
          pending={remove.isPending}
          onConfirm={(reset) => remove.mutate(server.id, { onSettled: reset })}
        />
      </div>
      <p className="t-ui break-all text-soft">{server.url}</p>
      <ul className="divide-y divide-rule border-y border-rule">
        {server.tools.map((x) => {
          const state = mcpState(
            x,
            checks.find((c) => c.tool_id === x.id),
          )
          return (
            <li key={x.id} className="space-y-1 py-2">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="t-ui min-w-0 flex-1 font-mono">{x.name}</span>
                {x.level !== null && <LevelBadge level={x.level as Level} />}
                <StateText state={state} />
              </div>
              {x.description && <p className="t-ui text-soft">{x.description}</p>}
              <p className="t-ui text-soft">
                {t(x.read_only ? 'tools.mcp_read_only' : 'tools.mcp_writes')}
              </p>
              <ReasonLine state={state} where={{ provider: 'mcp' }} />
              {!x.approved && x.read_only && (
                <Button
                  size="sm"
                  loading={approve.isPending && approve.variables.name === x.name}
                  onClick={() => approve.mutate({ server: server.id, name: x.name })}
                  aria-label={`${t('tools.approve')} ${x.name}`}
                >
                  {t('tools.approve')}
                </Button>
              )}
            </li>
          )
        })}
      </ul>
      <ErrorMessage error={approve.error ?? remove.error} />
    </section>
  )
}

function AddServer() {
  const t = useToolsText()
  const add = useAddMcpServer()
  const [v, setV] = useState({ url: '', name: '', token: '' })
  const submit = (e: FormEvent) => {
    e.preventDefault()
    add.mutate(
      { url: v.url.trim(), name: v.name.trim(), token: v.token || null },
      {
        onSuccess: () => {
          setV({ url: '', name: '', token: '' })
          toast(t('tools.mcp_added'))
        },
      },
    )
  }
  const field = (key: keyof typeof v, label: Parameters<typeof t>[0], type = 'text') => (
    <label className="block space-y-1">
      <span className="t-ui text-soft">{t(label)}</span>
      <Input
        type={type}
        required={key !== 'token'}
        autoComplete="off"
        value={v[key]}
        onChange={(e) => setV({ ...v, [key]: e.target.value })}
      />
    </label>
  )
  return (
    <form onSubmit={submit} aria-labelledby="mcp-add" className="space-y-3 pt-4">
      <Kicker>
        <span id="mcp-add">{t('tools.mcp_add')}</span>
      </Kicker>
      {field('url', 'tools.mcp_url', 'url')}
      {field('name', 'tools.mcp_name')}
      {field('token', 'tools.mcp_token', 'password')}
      <ReasonError error={add.error} />
      <Button type="submit" loading={add.isPending}>
        {t('tools.mcp_add')}
      </Button>
    </form>
  )
}
