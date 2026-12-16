import { ConfirmButton } from '@/components/ConfirmButton'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { Kicker } from '@/components/type/Kicker'
import { useI18n, useT } from '@/i18n'
import { toolText } from '@/lib/toolText'
import { type Permission, usePermissions, useRevokePermission } from './api'
import { useAgentsText } from './messages'
import { PermissionForm } from './PermissionForm'

/** The standing permissions this agent may use at level 4 (its own and those for every agent),
 *  each revocable at once; then the form to add one. */
export function Permissions({ agentId }: { agentId: string }) {
  const t = useAgentsText()
  const perms = usePermissions()
  const mine = (perms.data ?? []).filter((p) => !p.agent_id || p.agent_id === agentId)
  return (
    <section aria-labelledby="agent-perms" className="space-y-3">
      <Kicker>
        <span id="agent-perms">{t('agents.perms')}</span>
      </Kicker>
      <p className="t-note">{t('agents.perms_lead')}</p>
      {perms.error ? (
        <ErrorMessage error={perms.error} />
      ) : perms.isPending ? (
        <ListSkeleton rows={2} />
      ) : mine.length === 0 ? (
        <p className="t-ui text-soft">{t('agents.perms_empty')}</p>
      ) : (
        <ul className="divide-y divide-rule border-y border-rule">
          {mine.map((p) => (
            <PermissionRow key={p.id} p={p} />
          ))}
        </ul>
      )}
      {!perms.error && <PermissionForm agentId={agentId} />}
    </section>
  )
}

function PermissionRow({ p }: { p: Permission }) {
  const t = useAgentsText()
  const tt = useT()
  const { lang } = useI18n()
  const revoke = useRevokePermission()
  const name = toolText(tt, p.tool_id, 'name')
  return (
    <li className="flex flex-wrap items-center gap-3 py-2">
      <span className="min-w-0 flex-1">
        <span className="t-body block font-semibold break-words">
          {name} → {p.target}
        </span>
        <span className="t-ui block text-soft">
          {t('agents.perm_line', {
            cap: p.daily_cap,
            date: p.expires_at ? new Date(p.expires_at).toLocaleDateString(lang) : '',
          })}
          {!p.agent_id && ` · ${t('agents.perm_all')}`}
        </span>
      </span>
      <ConfirmButton
        label={t('agents.revoke')}
        confirmLabel={t('agents.revoke_confirm')}
        aria-label={`${t('agents.revoke')}: ${name} → ${p.target ?? ''}`}
        pending={revoke.isPending}
        onConfirm={(reset) => revoke.mutate(p.id, { onSettled: reset })}
      />
      <ErrorMessage error={revoke.error} />
    </li>
  )
}
