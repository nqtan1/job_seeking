import { LayoutDashboard, MessageSquare, PanelLeft } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link, NavLink, useLocation } from 'react-router'
import { LanguageSelect } from '@/components/LanguageSelect'
import { useT } from '@/i18n'
import { RadarBadge } from '@/features/radar/RadarBadge'
import { useMe, useSetLanguage } from '@/features/settings/api'
import { cn } from 'cn'
import { AccountMenu } from './AccountMenu'
import { inPlace, navFor } from './nav'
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

/** The left column: the places, Admin, recent items, account. Shared by desktop and the mobile drawer. */
export function Sidebar({ collapsed, onToggle }: { collapsed: boolean; onToggle?: () => void }) {
  const t = useT()
  const me = useMe().data
  const isAdmin = me?.is_admin
  const setLanguage = useSetLanguage()
  const { pathname } = useLocation()
  const places = navFor(me)
  return (
    <div className={cn('flex h-full flex-col gap-1', collapsed ? 'p-2' : 'px-3.5 pt-5 pb-2')}>
      <div className="flex items-center justify-between gap-2 px-1 pb-3">
        <Link to="/" className="flex items-center gap-2.5 text-base font-bold">
          <span
            aria-hidden
            className="grid size-[30px] shrink-0 place-items-center rounded-[9px] bg-primary text-[15px] text-primary-foreground"
          >
            R
          </span>
          <Label collapsed={collapsed}>RecruitAI</Label>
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
        {places.map((p) => (
          <Link
            key={p.to}
            to={p.to}
            aria-current={inPlace(p, pathname) ? 'page' : undefined}
            className={place(inPlace(p, pathname))}
            title={t(p.label)}
          >
            <p.icon className="size-[18px] shrink-0" />
            <Label collapsed={collapsed}>{t(p.label)}</Label>
            {p.to === '/tools' && <RadarBadge collapsed={collapsed} />}
          </Link>
        ))}
      </nav>
      {isAdmin && (
        <nav aria-label={t('nav.more')} className="space-y-0.5 pt-3">
          {!collapsed && (
            <p className="px-2 pb-1 text-xs font-medium text-muted-foreground">{t('nav.more')}</p>
          )}
          <NavLink to="/admin" className={({ isActive }) => place(isActive)} title={t('nav.admin')}>
            <LayoutDashboard className="size-[18px] shrink-0" />
            <Label collapsed={collapsed}>{t('nav.admin')}</Label>
          </NavLink>
        </nav>
      )}
      <RunningNow collapsed={collapsed} />
      {/* Always takes the free height, so the account row stays at the very bottom. */}
      <div className="min-h-0 flex-1 overflow-y-auto">{!collapsed && <Recent />}</div>
      <Link
        to="/chat"
        title={t('nav.ask_assistant')}
        className={cn(
          'mb-1 flex items-center gap-2.5 rounded-xl border p-3 text-sm font-semibold hover:bg-accent/60',
          collapsed && 'justify-center p-2',
        )}
      >
        <MessageSquare className="size-[18px] shrink-0" />
        <Label collapsed={collapsed}>{t('nav.ask_assistant')}</Label>
      </Link>
      {!collapsed && (
        <div className="px-1 pb-1">
          <LanguageSelect id="sidebar-language" onChange={(l) => setLanguage.mutate(l)} />
        </div>
      )}
      <AccountMenu collapsed={collapsed} />
    </div>
  )
}
