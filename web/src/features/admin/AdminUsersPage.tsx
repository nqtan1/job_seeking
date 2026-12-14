import {
  Activity,
  Briefcase,
  ClipboardList,
  FileText,
  IdCard,
  SearchX,
  ShieldAlert,
  UserPlus,
  Users,
} from 'lucide-react'
import { useState } from 'react'
import { ConfirmButton } from '@/components/ConfirmButton'
import { EmptyState } from '@/components/EmptyState'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Page } from '@/components/Page'
import { Panel, Stat } from '@/components/Panel'
import { ListSkeleton } from '@/components/Skeleton'
import { StatusBadge } from '@/components/StatusBadge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useI18n } from '@/i18n'
import { STATUS_KEY } from '@/features/tracker/constants'
import type { Status } from '@/features/tracker/api'
import { useAuthUser } from '@/lib/auth'
import { relTime, when } from '@/lib/time'
import { H_SECTION, PANEL } from '@/lib/ui'
import { cn } from 'cn'
import { AdminTabs } from './AdminTabs'
import { PAGE, useAdminStats, useAdminUsers, useSetBlocked } from './api'

type Stats = NonNullable<ReturnType<typeof useAdminStats>['data']>

/** The key numbers; a hint ("+3 this week") follows its label. */
function StatGrid({ s }: { s: Stats }) {
  const { t, locale } = useI18n()
  const { users, content } = s
  const aiTotal = s.ai_last_30d.reduce((sum, a) => sum + a.calls, 0)
  const unverified = s.ai_calls_unverified_30d
  const share = (aiTotal ? unverified / aiTotal : 0).toLocaleString(locale, { style: 'percent' })
  const items = [
    [users.total, t('admin.stat.users'), t('admin.stat.new_week', { n: users.new_7d }), Users],
    [
      users.active_7d,
      t('admin.stat.active7'),
      t('admin.stat.active30', { n: users.active_30d }),
      Activity,
    ],
    [content.profiles, t('admin.stat.profiles'), '', IdCard],
    [content.jobs, t('admin.stat.jobs'), '', Briefcase],
    [content.letters, t('admin.stat.letters'), '', FileText],
    [content.applications, t('admin.stat.applications'), '', ClipboardList],
    [users.new_30d, t('admin.stat.new30'), '', UserPlus],
    [
      unverified,
      t('admin.stat.ai_unverified'),
      t('admin.stat.ai_unverified_share', { pct: share }),
      ShieldAlert,
    ],
  ] as const
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {items.map(([value, label, hint, icon]) => (
        <Stat
          key={label}
          value={value.toLocaleString(locale)}
          label={hint ? `${label} · ${hint}` : label}
          icon={icon}
        />
      ))}
    </div>
  )
}

/** A label and a number per line. */
function Rows({ rows, empty }: { rows: [string, string][]; empty: string }) {
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">{empty}</p>
  return (
    <ul className="divide-y text-sm">
      {rows.map(([k, v]) => (
        <li key={k} className="flex justify-between gap-3 py-2">
          <span className="min-w-0 break-words">{k}</span>
          <span className="shrink-0 text-right text-muted-foreground tabular-nums">{v}</span>
        </li>
      ))}
    </ul>
  )
}

/** Platform numbers only: counts, never anyone's content. */
function Overview() {
  const { t, locale } = useI18n()
  const num = (n: number) => n.toLocaleString(locale)
  const stats = useAdminStats()
  if (stats.isPending) return <ListSkeleton rows={2} />
  if (stats.isError) return <ErrorMessage error={stats.error} />
  const { applications_by_status: byStatus, ai_last_30d: ai, signups_by_day: days } = stats.data
  const peak = Math.max(1, ...days.map((d) => d.count))
  return (
    <div className="space-y-6">
      <StatGrid s={stats.data} />
      <Panel title={t('admin.signups')}>
        {days.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('admin.no_signups')}</p>
        ) : (
          <div
            role="img"
            aria-label={t('admin.signups_aria')}
            className="flex h-24 items-end gap-1"
          >
            {days.map((d) => (
              <div
                key={d.day}
                title={`${d.day}: ${d.count}`}
                style={{ height: `${(d.count / peak) * 100}%` }}
                className="min-h-1 flex-1 rounded-t bg-primary"
              />
            ))}
          </div>
        )}
      </Panel>
      <div className="grid gap-6 md:grid-cols-2">
        <Panel title={t('admin.apps_by_status')}>
          <Rows
            empty={t('admin.none_yet')}
            rows={Object.entries(byStatus).map(([s, n]) => [
              s in STATUS_KEY ? t(STATUS_KEY[s as Status]) : s.replace('_', ' '),
              num(n),
            ])}
          />
        </Panel>
        <Panel title={t('admin.ai_usage')}>
          <Rows
            empty={t('admin.no_ai_calls')}
            rows={ai.map((a) => [
              a.feature,
              t('admin.ai_row', {
                calls: num(a.calls),
                tokens: num(a.input_tokens + a.output_tokens),
              }) + (a.errors > 0 ? t('admin.ai_errors', { n: a.errors }) : ''),
            ])}
          />
        </Panel>
      </div>
    </div>
  )
}

/** Admin-only (the API answers 403 to anyone else). Account metadata only, never user content. */
export function AdminUsersPage() {
  const { t } = useI18n()
  const [q, setQ] = useState('')
  const [page, setPage] = useState(0)
  const users = useAdminUsers(q, page)
  const setBlocked = useSetBlocked()
  const me = useAuthUser()?.email?.toLowerCase()
  const total = users.data?.total ?? 0
  const th = 'p-3 font-medium whitespace-nowrap'
  return (
    <Page title={t('admin.title')} description={t('admin.users.description')}>
      <AdminTabs />
      <Overview />
      <section aria-labelledby="admin-users" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="admin-users" className={H_SECTION}>
            {t('admin.users')}
          </h2>
          <Input
            type="search"
            aria-label={t('admin.search_aria')}
            placeholder={t('admin.search_ph')}
            value={q}
            onChange={(e) => {
              setQ(e.target.value)
              setPage(0)
            }}
            className="w-full sm:max-w-xs"
          />
        </div>
        {users.isPending && <ListSkeleton rows={4} />}
        <ErrorMessage error={users.error} />
        <ErrorMessage error={setBlocked.error} />
        {users.data && (
          <>
            {/* Phone: the table scrolls sideways under a sticky email column. */}
            <div className={cn(PANEL, 'overflow-x-auto p-0')}>
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr className="border-b">
                    <th className={cn(th, 'sticky left-0 bg-card')}>{t('admin.col.email')}</th>
                    <th className={th}>{t('admin.col.joined')}</th>
                    <th className={th}>{t('admin.col.last_active')}</th>
                    <th className={th}>{t('admin.col.status')}</th>
                    <th className="p-3" />
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {users.data.items.map((u) => (
                    <UserRow key={u.id} u={u} me={me} setBlocked={setBlocked} />
                  ))}
                  {users.data.items.length === 0 && (
                    <tr>
                      <td colSpan={5}>
                        <EmptyState compact icon={SearchX} title={t('admin.no_users')} />
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="flex items-center justify-between gap-3 text-sm text-muted-foreground">
              <span>{t('admin.user_count', { count: total })}</span>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={page === 0}
                  onClick={() => setPage(page - 1)}
                >
                  {t('admin.previous')}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={(page + 1) * PAGE >= total}
                  onClick={() => setPage(page + 1)}
                >
                  {t('admin.next')}
                </Button>
              </div>
            </div>
          </>
        )}
      </section>
    </Page>
  )
}

/** A relative date ("3 days ago"), the full date on hover. */
function Ago({ iso }: { iso: string | null }) {
  const { locale } = useI18n()
  if (!iso) return <span className="text-muted-foreground">—</span>
  return (
    <time dateTime={iso} title={when(iso, locale)}>
      {relTime(iso, locale)}
    </time>
  )
}

function UserRow({
  u,
  me,
  setBlocked,
}: {
  u: NonNullable<ReturnType<typeof useAdminUsers>['data']>['items'][number]
  me: string | undefined
  setBlocked: ReturnType<typeof useSetBlocked>
}) {
  const { t } = useI18n()
  return (
    <tr>
      <td className="sticky left-0 max-w-[55vw] bg-card p-3 sm:max-w-none">
        <span className="block truncate font-medium" title={u.email}>
          {u.email}
        </span>
        {u.display_name && (
          <span className="block truncate text-xs text-muted-foreground">{u.display_name}</span>
        )}
      </td>
      <td className="p-3 whitespace-nowrap">
        <Ago iso={u.created_at} />
      </td>
      <td className="p-3 whitespace-nowrap">
        <Ago iso={u.last_active_at} />
      </td>
      <td className="p-3">
        <StatusBadge tone={u.blocked ? 'danger' : 'outline'}>
          {t(u.blocked ? 'admin.blocked' : 'admin.active')}
        </StatusBadge>
      </td>
      <td className="p-3 text-right">
        {u.email.toLowerCase() !== me &&
          (u.blocked ? (
            <Button
              size="sm"
              variant="outline"
              disabled={setBlocked.isPending}
              aria-label={t('admin.unblock_aria', { email: u.email })}
              onClick={() => setBlocked.mutate({ id: u.id, blocked: false })}
            >
              {t('admin.unblock')}
            </Button>
          ) : (
            <ConfirmButton
              label={t('admin.block')}
              aria-label={t('admin.block_aria', { email: u.email })}
              confirmLabel={t('admin.confirm_block')}
              confirmAriaLabel={t('admin.confirm_block_aria', { email: u.email })}
              pending={setBlocked.isPending}
              onConfirm={(reset) =>
                setBlocked.mutate({ id: u.id, blocked: true }, { onSettled: reset })
              }
            />
          ))}
      </td>
    </tr>
  )
}
