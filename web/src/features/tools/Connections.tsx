import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { ConfirmButton } from '@/components/ConfirmButton'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { Kicker } from '@/components/type/Kicker'
import { Rule } from '@/components/type/Rule'
import { Button, buttonVariants } from '@/components/ui/button'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Switch } from '@/components/ui/switch'
import { useMe } from '@/lib/me'
import { useConnectGoogle, useConnections, useDisconnectGoogle, useSaveTelegram } from './api'
import { type ToolsKey, useToolsText } from './messages'
import { SetupGuideButton } from './SetupGuide'

const STATUS: Record<string, ToolsKey> = {
  active: 'tools.conn.active',
  pending: 'tools.conn.pending',
  expired: 'tools.conn.expired',
}

/** An account's panel: its name, what it is for, its status, then what can be done. */
function AccountPanel({
  provider,
  lead,
  children,
}: {
  provider: 'google' | 'telegram'
  lead: ToolsKey
  children: (status: string | undefined) => ReactNode
}) {
  const t = useToolsText()
  const list = useConnections()
  const status = list.data?.items.find((c) => c.provider === provider)?.status
  const available = list.data?.[`${provider}_available`]
  return (
    <article aria-labelledby="conn-title" className="space-y-3">
      <Kicker>{t('tools.connections')}</Kicker>
      <h2 id="conn-title" className="t-display-m">
        {t(`tools.${provider}`)}
      </h2>
      <p className="t-body">{t(lead)}</p>
      <Rule kind="ink" />
      {list.error ? (
        <ErrorMessage error={list.error} />
      ) : list.isPending ? (
        <ListSkeleton rows={1} />
      ) : !available ? (
        <div className="space-y-2">
          <p role="status" className="t-note">
            {t('tools.conn.unavailable')}
          </p>
          <SetupGuideButton id={provider} ready={false} />
        </div>
      ) : (
        <>
          <p role="status" className="t-ui font-semibold">
            {t(STATUS[status ?? ''] ?? 'tools.conn.none')}
          </p>
          {children(status)}
          {status !== 'active' && <SetupGuideButton id={provider} ready />}
        </>
      )}
    </article>
  )
}

export function GooglePanel() {
  const t = useToolsText()
  const connect = useConnectGoogle()
  const disconnect = useDisconnectGoogle()
  return (
    <AccountPanel provider="google" lead="tools.google_lead">
      {(status) => (
        <div className="space-y-2">
          {status === 'active' ? (
            <ConfirmButton
              variant="outline"
              label={t('tools.disconnect')}
              confirmLabel={t('tools.disconnect_confirm')}
              cancelLabel={t('tools.cancel')}
              pending={disconnect.isPending}
              onConfirm={(reset) => disconnect.mutate(undefined, { onSettled: reset })}
            />
          ) : (
            <Button loading={connect.isPending} onClick={() => connect.mutate()}>
              {t(status === 'expired' ? 'tools.reconnect_google' : 'tools.connect_google')}
            </Button>
          )}
          <ErrorMessage error={connect.error ?? disconnect.error} />
        </div>
      )}
    </AccountPanel>
  )
}

/** Telegram links through the bot on the Accounts page; here its status and the way there. */
export function TelegramPanel() {
  const t = useToolsText()
  return (
    <AccountPanel provider="telegram" lead="tools.telegram_lead">
      {(status) => (
        <div className="space-y-3">
          {status === 'active' && <TelegramChoices />}
          <Link to="/accounts" className={buttonVariants({ variant: 'outline' })}>
            {t('tools.manage_telegram')}
          </Link>
        </div>
      )}
    </AccountPanel>
  )
}

const REPORTS = ['all', 'problems', 'none'] as const

/** The chief on Telegram (ADR 0090): may the person chat there, and what is sent there. */
function TelegramChoices() {
  const t = useToolsText()
  const chief = !!useMe().data?.chief_enabled
  const linked = useConnections().data?.items.find((c) => c.provider === 'telegram')
  const save = useSaveTelegram()
  if (!chief || !linked) return null
  // what is being saved shows at once
  const chat = save.isPending
    ? (save.variables.chat_enabled ?? linked.chat_enabled)
    : linked.chat_enabled
  const reports = save.isPending ? (save.variables.reports ?? linked.reports) : linked.reports
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <span id="tg-chat" className="t-body min-w-0 flex-1">
          {t('tools.tg.chat')}
        </span>
        <Switch
          aria-labelledby="tg-chat"
          on={chat}
          disabled={save.isPending}
          onChange={(on) => save.mutate({ chat_enabled: on })}
        />
      </div>
      <label className="t-body flex flex-wrap items-center gap-3">
        <span className="min-w-0 flex-1">{t('tools.tg.reports')}</span>
        <NativeSelect
          size="sm"
          value={reports}
          onChange={(e) => save.mutate({ reports: e.target.value as (typeof REPORTS)[number] })}
        >
          {REPORTS.map((r) => (
            <NativeSelectOption key={r} value={r}>
              {t(`tools.tg.${r}`)}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </label>
      <ErrorMessage error={save.error} />
    </div>
  )
}
