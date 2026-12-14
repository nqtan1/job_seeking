import { APP_NAME } from '@/lib/brand'
import { Sparkles } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Outlet } from 'react-router'
import { Toaster } from '@/components/Toaster'
import { SessionGuard } from '@/features/auth/SessionGuard'
import { useMe } from '@/features/settings/api'
import { setLang } from '@/i18n'
import { useRadarTitle } from '@/features/radar/useRadarTitle'
import { cn } from 'cn'
import { ColdStartNotice } from './ColdStartNotice'
import { BottomTabs, PlaceTabs } from './PlaceTabs'
import { Sidebar } from './Sidebar'

const KEY = 'sidebar-collapsed'
const readCollapsed = () => {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

/** The shell: the left column holds the places and the account; the main area takes the rest.
 *  On a phone the places are a bottom tab bar and the column is a drawer. */
export function AppLayout() {
  const [collapsed, setCollapsed] = useState(readCollapsed)
  const [drawer, setDrawer] = useState(false)
  const opener = useRef<HTMLElement | null>(null)
  const panel = useRef<HTMLElement>(null)
  // Focus goes into the drawer on open and back to the Menu button on close.
  const openDrawer = () => {
    opener.current = document.activeElement as HTMLElement | null
    setDrawer(true)
  }
  const closeDrawer = () => {
    setDrawer(false)
    opener.current?.focus()
  }
  useRadarTitle()
  // The account's language wins over this device's guess, on every sign-in.
  const language = useMe().data?.language
  useEffect(() => {
    if (language) setLang(language)
  }, [language])

  useEffect(() => {
    try {
      localStorage.setItem(KEY, collapsed ? '1' : '0')
    } catch {
      /* the choice then lasts for the session only */
    }
  }, [collapsed])

  useEffect(() => {
    if (!drawer) return
    panel.current?.querySelector<HTMLElement>('a, button')?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setDrawer(false)
      opener.current?.focus()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [drawer])

  return (
    <div className="flex h-dvh overflow-hidden bg-background">
      <SessionGuard />
      <aside
        className={cn(
          'hidden shrink-0 border-r bg-sidebar text-sidebar-foreground transition-[width] duration-200 md:block',
          collapsed ? 'w-14' : 'w-64',
        )}
      >
        <Sidebar collapsed={collapsed} onToggle={() => setCollapsed(!collapsed)} />
      </aside>

      {drawer && (
        <div className="fixed inset-0 z-40 md:hidden">
          <div className="absolute inset-0 bg-black/40" onClick={closeDrawer} />
          <aside
            ref={panel}
            onClick={(e) => (e.target as HTMLElement).closest('a') && closeDrawer()}
            className="relative h-full w-72 max-w-[85vw] border-r bg-sidebar text-sidebar-foreground shadow-xl"
          >
            <Sidebar collapsed={false} />
          </aside>
        </div>
      )}

      <div className="group/shell flex min-w-0 flex-1 flex-col">
        <div className="flex h-14 shrink-0 items-center gap-2 border-b px-3 md:hidden">
          <span className="flex items-center gap-2 text-base font-semibold">
            <Sparkles aria-hidden className="size-5 text-primary" /> {APP_NAME}
          </span>
        </div>
        <ColdStartNotice />
        {/* `relative`: screen-reader-only and other absolutely placed bits stay inside this scroll area, or
            they stretch the whole document and a second scrollbar appears */}
        <PlaceTabs />
        <main className="relative min-h-0 flex-1 overflow-y-auto">
          <Outlet />
        </main>
        <BottomTabs menuOpen={drawer} onMenu={drawer ? closeDrawer : openDrawer} />
      </div>
      <Toaster />
    </div>
  )
}
