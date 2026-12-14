import { Menu } from 'lucide-react'
import { Link, NavLink, useLocation } from 'react-router'
import { RadarBadge } from '@/features/radar/RadarBadge'
import { useMe } from '@/features/settings/api'
import { useT } from '@/i18n'
import { cn } from 'cn'
import { inPlace, PHONE, tabsFor } from './nav'

/** The screens of the current page, as a tab row above it (nothing for a one-screen page). */
export function PlaceTabs() {
  const t = useT()
  const { pathname } = useLocation()
  const tabs = tabsFor(useMe().data, pathname)
  if (!tabs || tabs.length < 2) return null
  // Tab text lines up with the page title: same container as `Page` (72rem, or full width when the
  // page says `data-wide`); a tab pads px-3, so the row pads 12 px less than the page.
  return (
    <nav aria-label={t('nav.section')} className="shrink-0 border-b">
      <div className="mx-auto flex w-full max-w-6xl gap-1 overflow-x-auto px-1 pt-2 group-has-data-wide/shell:max-w-none sm:px-3 lg:px-5">
        {tabs.map(({ to, label }) => (
          <NavLink
            key={to}
            to={to}
            className={({ isActive }) =>
              cn(
                'flex items-center gap-2 border-b-2 px-3 py-2 text-sm transition-colors',
                isActive
                  ? 'border-primary font-medium'
                  : 'border-transparent text-muted-foreground hover:text-foreground',
              )
            }
          >
            {t(label)}
            {to === '/radar' && <RadarBadge />}
          </NavLink>
        ))}
      </div>
    </nav>
  )
}

/** Phone only: four places one thumb away, and Menu, which opens the drawer with the full sidebar. */
export function BottomTabs({ menuOpen, onMenu }: { menuOpen: boolean; onMenu: () => void }) {
  const t = useT()
  const { pathname } = useLocation()
  const item = 'flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[11px]'
  return (
    <nav
      aria-label={t('nav.places')}
      className="flex shrink-0 border-t bg-background pb-[env(safe-area-inset-bottom)] md:hidden"
    >
      {PHONE.map((p) => {
        const on = inPlace(p, pathname)
        return (
          <Link
            key={p.to}
            to={p.to}
            aria-current={on ? 'page' : undefined}
            className={cn(item, on ? 'font-medium text-primary' : 'text-muted-foreground')}
          >
            <p.icon className="size-5" />
            {t(p.label)}
          </Link>
        )
      })}
      <button
        type="button"
        aria-expanded={menuOpen}
        onClick={onMenu}
        className={cn(item, 'text-muted-foreground')}
      >
        <Menu className="size-5" />
        {t('nav.menu')}
      </button>
    </nav>
  )
}
