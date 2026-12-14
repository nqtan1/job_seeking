import { APP_NAME } from '@/lib/brand'
import { LayoutDashboard, PanelLeft, Sparkles } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router'
import { useT } from '@/i18n'
import { RadarBadge } from '@/features/radar/RadarBadge'
import { useMe } from '@/features/settings/api'
import { followUps } from '@/features/today/followUps'
import { useApplications } from '@/features/tracker/api'
import { cn } from 'cn'
import { AccountMenu } from './AccountMenu'
import { CountBadge } from '@/components/CountBadge'
import { CHAT, inPlace, navFor } from './nav'
import { Recent } from './Recent'
import { RunningNow } from './RunningNow'

/** A main menu row, as in the mockup: roomier, the active one indigo on accent. */
const place = (on: boolean) =>
  cn(
    'flex items-center gap-3 rounded-[10px] px-2.5 py-2.5 text-sm transition-colors',
    on ? 'bg-accent font-semibold text-primary' : 'font-medium hover:bg-accent/60',
  )

function Label({ collapsed, children }: { collapsed: boolean; children: ReactNode }) {
  return <span className={cn('truncate', collapsed && 'sr-only')}>{children}</span>
}

/** Applications to follow up, beside the Applications row (same rule as Home's reminder). */
function FollowUpBadge({ collapsed }: { collapsed: boolean }) {
  const t = useT()
  const [now] = useState(Date.now) // once per mount: render stays pure
  const count = followUps(useApplications().data ?? [], now)
  return <CountBadge count={count} label={t('nav.follow_ups', { count })} collapsed={collapsed} />
}

type Row = ReturnType<typeof navFor>[number]

/** The rows of the menu, a named group (heading, or a divider when collapsed) around each run of
 *  rows that share one. */
function Rows({ rows, collapsed }: { rows: Row[]; collapsed: boolean }) {
  const t = useT()
  const { pathname } = useLocation()
  const runs: Row[][] = []
  for (const r of rows) {
    const last = runs.at(-1)
    if (last && r.group && last[0].group === r.group) last.push(r)
    else runs.push([r])
  }
  const link = (p: Row) => (
    <Link
      key={p.to}
      to={p.to}
      aria-current={inPlace(p, pathname) ? 'page' : undefined}
      className={place(inPlace(p, pathname))}
      title={t(p.label)}
    >
      <p.icon className="size-[18px] shrink-0" />
      <Label collapsed={collapsed}>{t(p.label)}</Label>
      {p.to === '/jobs' && <RadarBadge collapsed={collapsed} />}
      {p.to === '/tracker' && <FollowUpBadge collapsed={collapsed} />}
    </Link>
  )
  return runs.map((run) => {
    const group = run[0].group
    if (!group) return run.map(link)
    return (
      <div key={group} role="group" aria-label={t(group)} className="space-y-1 pt-2">
        {collapsed ? (
          <hr aria-hidden className="mx-1 border-sidebar-border" />
        ) : (
          <p aria-hidden className="px-2.5 pb-0.5 text-xs font-medium text-muted-foreground">
            {t(group)}
          </p>
        )}
        {run.map(link)}
      </div>
    )
  })
}

/** The left column: Ask, the menu rows, running runs, chats, Admin, account. Shared by desktop
 *  and the phone drawer (ADR 0051). */
export function Sidebar({ collapsed, onToggle }: { collapsed: boolean; onToggle?: () => void }) {
  const t = useT()
  const me = useMe().data
  const { pathname } = useLocation()
  const asking = CHAT.on(pathname)
  return (
    <div className={cn('flex h-full flex-col gap-1', collapsed ? 'p-2' : 'px-3.5 pt-5 pb-2')}>
      <div className="flex items-center justify-between gap-2 px-1 pb-3">
        {/* The landing's brand: same mark, same name. */}
        <Link
          to="/"
          className={cn('flex items-center gap-2 text-base font-semibold', collapsed && 'p-1.5')}
        >
          <Sparkles aria-hidden className="size-5 shrink-0 text-primary" />
          <Label collapsed={collapsed}>{APP_NAME}</Label>
        </Link>
        {onToggle && (
          <button
            aria-label={collapsed ? t('nav.expand') : t('nav.collapse')}
            onClick={onToggle}
            className="grid size-8 place-items-center rounded-lg text-muted-foreground hover:bg-sidebar-accent"
          >
            <PanelLeft className="size-4" />
          </button>
        )}
      </div>
      <nav aria-label={t('nav.main')} className="space-y-1">
        <Link
          to={CHAT.to}
          title={t('nav.ask_assistant')}
          aria-current={asking ? 'page' : undefined}
          className={cn(
            'mb-2 flex items-center gap-2.5 rounded-xl border bg-card px-3 py-2.5 text-sm font-medium shadow-panel hover:bg-accent/60',
            asking && 'border-primary/40 bg-accent text-primary',
            collapsed && 'justify-center p-2',
          )}
        >
          <CHAT.icon className="size-[18px] shrink-0" />
          <Label collapsed={collapsed}>{t('nav.ask_assistant')}</Label>
        </Link>
        <Rows rows={navFor(me)} collapsed={collapsed} />
      </nav>
      <RunningNow collapsed={collapsed} />
      {/* Always takes the free height, so Admin and the account stay at the very bottom. */}
      <div className="min-h-0 flex-1 overflow-y-auto">{!collapsed && <Recent />}</div>
      {me?.is_admin && (
        <NavLink to="/admin" className={({ isActive }) => place(isActive)} title={t('nav.admin')}>
          <LayoutDashboard className="size-[18px] shrink-0" />
          <Label collapsed={collapsed}>{t('nav.admin')}</Label>
        </NavLink>
      )}
      <AccountMenu collapsed={collapsed} />
    </div>
  )
}
