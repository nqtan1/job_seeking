import '@fontsource/instrument-serif/latin-400.css'
import '@fontsource-variable/source-serif-4/wght.css'
import '@fontsource-variable/inter/wght.css'
import { useEffect, useState } from 'react'
import { Link, Outlet, useLocation } from 'react-router'
import { Rule } from '@/components/type/Rule'
import { Toaster } from '@/components/Toaster'
import { PauseControl } from '@/features/agents/PauseControl'
import { SessionGuard } from '@/features/auth/SessionGuard'
import { Season } from '@/features/seasons/Season'
import { useRadarTitle } from '@/features/radar/useRadarTitle'
import { useMe } from '@/lib/me'
import { useAuthUser } from '@/lib/auth'
import { APP_NAME } from '@/lib/brand'
import { useToday } from '@/lib/inbox'
import { setLang } from '@/i18n'
import { DAYBOOK_SKIN } from '@/lib/ui'
import { cn } from 'cn'
import { ColdStartNotice, OfflineNotice } from './ColdStartNotice'
import { initials, PLACES, useShellWords } from './daybook-nav'
import { MenuSheet, PhoneBar } from './PhoneBar'

const FOCUS =
  'outline-offset-2 focus-visible:outline-2 focus-visible:outline-vermilion rounded-(--control-radius)'

/** The one page frame: masthead and content share it (wide: up to 1440 px, margins 32-40, 24 on a phone). */
const FRAME = 'mx-auto w-full max-w-[1440px] px-(--gutter) md:px-8 xl:px-10'

/** Screens laid out as a workspace (`pane`: columns that scroll on their own). The page scrolls only
 *  when the window has no room for them, so nothing is ever out of reach. */
const FILL =
  /^\/automate\/?$|^\/automations\/runs\/|^\/(|work\/[^/]+|chat|library|diary|agents|tools|inbox|jobs|radar|tracker|profile|cv-review|letters)\/?(\/.*)?$/

/** A conversation is one screen at every size: its header and message box stay, the messages scroll.
 *  On a phone it takes the masthead's room too. */
const TALK = /^\/(chat|work\/[^/]+)\/?(\/.*)?$/

/** The Daybook shell: a paper page under a masthead, no sidebar. On a phone (< 768 px) the places
 *  move to a bottom bar (Today, Work, Ask, Inbox, Menu); the Menu sheet holds every place. */
export function DaybookShell() {
  const w = useShellWords()
  const me = useMe().data
  const { pathname } = useLocation()
  const talk = TALK.test(pathname)
  const height = talk ? 'h-full' : FILL.test(pathname) && 'pane:h-full'
  const inbox = useToday((d) => d.needs_you.length).data ?? 0
  const [menu, setMenu] = useState<HTMLElement | null>(null) // the button that opened the Menu
  const closeMenu = () => {
    menu?.focus()
    setMenu(null)
  }
  useRadarTitle(inbox)
  useEffect(() => {
    if (me?.language) setLang(me.language)
  }, [me?.language])

  return (
    <div className="isolate flex h-dvh flex-col bg-paper font-serif text-ink">
      <SessionGuard />
      <a
        href="#daybook-main"
        className={cn(
          'sr-only z-50 bg-sheet px-3 py-2 font-ui text-[13px] focus:not-sr-only focus:absolute',
          FOCUS,
        )}
      >
        {w('skip')}
      </a>
      <header
        className={cn(
          'shrink-0 [view-transition-name:masthead] pt-[max(0.5rem,env(safe-area-inset-top))] typing:hidden',
          talk && 'max-md:hidden',
        )}
      >
        {/* the places take a row of their own, under the buttons, when both do not fit (long words) */}
        <div className={cn(FRAME, 'flex flex-wrap-reverse items-center gap-x-4')}>
          <Places />
          <Season />
          <Corner inbox={inbox} onMenu={setMenu} />
        </div>
        <div className={FRAME}>
          <div className="mt-0.5 border-t border-ink" />
          <Rule kind="double" className="mt-0.5" />
        </div>
      </header>
      <ColdStartNotice />
      <OfflineNotice />
      <main
        id="daybook-main"
        className={cn(
          'relative min-h-0 flex-1 overflow-y-auto max-md:pb-[calc(3.5rem+env(safe-area-inset-bottom))] typing:pb-0',
          talk && 'max-md:pt-[env(safe-area-inset-top)]',
        )}
      >
        <div className={cn(FRAME, talk ? 'py-2 md:py-5 typing:py-1' : 'py-4 md:py-5', height)}>
          {/* cards built before the Daybook wear its tokens */}
          <div className={cn(DAYBOOK_SKIN, height)}>
            <Outlet />
          </div>
        </div>
      </main>
      <PhoneBar inbox={inbox} onMenu={setMenu} />
      <MenuSheet open={!!menu} onClose={closeMenu} />
      <Toaster />
    </div>
  )
}

/** The masthead's right end: pause, inbox, menu, account. */
function Corner({ inbox, onMenu }: { inbox: number; onMenu: (opener: HTMLElement) => void }) {
  const w = useShellWords()
  const me = useMe().data
  const email = useAuthUser()?.email ?? ''
  return (
    <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-x-3 gap-y-1 font-ui text-[13px] md:shrink-0">
      {me?.helpers_enabled && <PauseControl />}
      <Link
        to="/inbox"
        className={cn(
          'max-md:hidden',
          inbox > 0 ? 'text-vermilion' : 'text-soft hover:text-ink',
          FOCUS,
        )}
      >
        {inbox > 0 ? w('needYou').replace('{n}', String(inbox)) : w('inbox')}
      </Link>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={(e) => onMenu(e.currentTarget)}
        className={cn('text-soft hover:text-ink max-md:hidden', FOCUS)}
      >
        {w('menu')}
      </button>
      <kbd
        title={w('search')}
        className="hidden rounded-(--control-radius) border border-rule px-1.5 py-0.5 text-[11px] text-soft lg:inline"
      >
        ⌘K
      </kbd>
      <Link
        to="/settings"
        aria-label={w('settings')}
        title={`${APP_NAME} · ${w('settings')}`}
        className={cn(
          'grid size-11 place-items-center rounded-full md:size-8 bg-ink text-[13px] font-semibold uppercase text-paper',
          FOCUS,
        )}
      >
        {initials(me?.user.display_name, email)}
      </Link>
    </div>
  )
}

/** The masthead's places (from 768 px; a phone has the bottom bar). */
function Places() {
  const w = useShellWords()
  const { pathname } = useLocation()
  return (
    <nav aria-label={w('main')} className="min-w-0 flex-auto max-md:hidden">
      <ul className="t-caps flex gap-3 overflow-x-auto lg:gap-5">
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
                {w(p.key)}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
