import '@fontsource/instrument-serif/latin-400.css'
import '@fontsource-variable/source-serif-4/wght.css'
import '@fontsource-variable/inter/wght.css'
import { useEffect } from 'react'
import { Link, Outlet, useLocation } from 'react-router'
import { Rule } from '@/components/type/Rule'
import { Toaster } from '@/components/Toaster'
import { PauseControl } from '@/features/agents/PauseControl'
import { SessionGuard } from '@/features/auth/SessionGuard'
import { useRadarTitle } from '@/features/radar/useRadarTitle'
import { useMe } from '@/features/settings/api'
import { useWaitingReviews } from '@/features/today/steps'
import { useAuthUser } from '@/lib/auth'
import { APP_NAME } from '@/lib/brand'
import { setLang, useI18n } from '@/i18n'
import { cn } from 'cn'
import { ColdStartNotice } from './ColdStartNotice'
import { initials, PLACES, WORDS } from './daybook-nav'

const FOCUS =
  'outline-offset-2 focus-visible:outline-2 focus-visible:outline-vermilion rounded-(--control-radius)'

/** The one page frame: masthead and content share it (design system: 1240 px, margins 56, 24 on a phone). */
const FRAME = 'mx-auto w-full max-w-[1240px] px-(--gutter) md:px-(--margin)'

/** The Daybook shell (`/me.daybook_ui`): a paper page under a masthead, no sidebar. On a narrow screen the
 *  places scroll sideways in their own row. */
export function DaybookShell() {
  const { lang } = useI18n()
  const w = WORDS[lang]
  const { pathname } = useLocation()
  const me = useMe().data
  const email = useAuthUser()?.email ?? ''
  const inbox = useWaitingReviews(!!me?.helpers_enabled).data?.length ?? 0
  useRadarTitle()
  useEffect(() => {
    if (me?.language) setLang(me.language)
  }, [me?.language])

  return (
    <div className="flex h-dvh flex-col bg-paper font-serif text-ink">
      <SessionGuard />
      <a
        href="#daybook-main"
        className={cn(
          'sr-only z-50 bg-sheet px-3 py-2 font-ui text-[13px] focus:not-sr-only focus:absolute',
          FOCUS,
        )}
      >
        {w.skip}
      </a>
      <header className="shrink-0 pt-3">
        <div className={cn(FRAME, 'flex items-center gap-4')}>
          <nav aria-label={w.main} className="min-w-0 flex-1 max-md:order-last max-md:basis-full">
            <ul className="t-caps flex gap-5 overflow-x-auto">
              {PLACES.map((p) => {
                const here = p.on(pathname)
                return (
                  <li key={p.to} className="shrink-0">
                    <Link
                      to={p.to}
                      aria-current={here ? 'page' : undefined}
                      className={cn(
                        'inline-block border-b-2 py-2 transition-colors duration-(--motion-quick)',
                        here
                          ? 'border-vermilion text-ink'
                          : 'border-transparent text-soft hover:text-ink',
                        FOCUS,
                      )}
                    >
                      {w[p.key]}
                    </Link>
                  </li>
                )
              })}
            </ul>
          </nav>
          <div className="ml-auto flex shrink-0 items-center gap-3 font-ui text-[13px] max-md:ml-auto">
            {me?.helpers_enabled && <PauseControl />}
            <Link
              to="/inbox"
              className={cn(inbox > 0 ? 'text-vermilion' : 'text-soft hover:text-ink', FOCUS)}
            >
              {inbox > 0 ? w.needYou.replace('{n}', String(inbox)) : w.inbox}
            </Link>
            <kbd
              title={w.search}
              className="hidden rounded-(--control-radius) border border-rule px-1.5 py-0.5 text-[11px] text-soft md:inline"
            >
              ⌘K
            </kbd>
            <Link
              to="/settings"
              aria-label={w.settings}
              title={`${APP_NAME} · ${w.settings}`}
              className={cn(
                'grid size-8 place-items-center rounded-full bg-ink text-[13px] font-semibold uppercase text-paper',
                FOCUS,
              )}
            >
              {initials(me?.user.display_name, email)}
            </Link>
          </div>
        </div>
        <div className={FRAME}>
          <div className="mt-1 border-t border-ink" />
          <Rule kind="double" className="mt-1" />
        </div>
      </header>
      <ColdStartNotice />
      <main id="daybook-main" className="relative min-h-0 flex-1 overflow-y-auto">
        <div className={cn(FRAME, 'py-6')}>
          <Outlet />
        </div>
      </main>
      <Toaster />
    </div>
  )
}
