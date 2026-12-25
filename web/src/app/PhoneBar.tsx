import { Menu } from 'lucide-react'
import { Link, useLocation } from 'react-router'
import { Modal } from '@/components/Modal'
import { signOut } from '@/lib/auth'
import { useMe } from '@/lib/me'
import { cn } from 'cn'
import { BAR, MENU, useShellWords } from './daybook-nav'

const FOCUS =
  'outline-offset-2 focus-visible:outline-2 focus-visible:outline-vermilion rounded-(--control-radius)'
const TAB = cn(
  'flex h-14 flex-col items-center justify-center gap-0.5 px-0.5 text-center font-ui text-[11px] leading-tight font-semibold',
  FOCUS,
)

/** The phone's bottom bar (hidden from 768 px): Today, Work, Ask, Inbox and the Menu button.
 *  It leaves while the keyboard is up, so the message keeps the room. */
export function PhoneBar({
  inbox,
  onMenu,
}: {
  inbox: number
  onMenu: (opener: HTMLElement) => void
}) {
  const w = useShellWords()
  const { pathname } = useLocation()
  return (
    <nav
      data-phone-bar
      aria-label={w('places')}
      className="fixed inset-x-0 bottom-0 z-40 border-t border-ink bg-paper pb-[env(safe-area-inset-bottom)] md:hidden typing:hidden"
    >
      <ul className="grid grid-cols-5 px-[env(safe-area-inset-left)]">
        {BAR.map((b) => {
          const here = b.on(pathname)
          return (
            <li key={b.key}>
              <Link
                to={b.to}
                aria-current={here ? 'page' : undefined}
                className={cn(TAB, here ? 'text-vermilion' : 'text-soft')}
              >
                <b.icon className="size-5 shrink-0" aria-hidden />
                <span>
                  {w(b.key)}
                  {b.key === 'inbox' && inbox > 0 && (
                    <span className="ml-1 text-vermilion tabular-nums">{inbox}</span>
                  )}
                </span>
              </Link>
            </li>
          )
        })}
        <li>
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={(e) => onMenu(e.currentTarget)}
            className={cn(TAB, 'w-full text-soft')}
          >
            <Menu className="size-5 shrink-0" aria-hidden />
            {w('menu')}
          </button>
        </li>
      </ul>
    </nav>
  )
}

/** Every place in one sheet (phone and masthead Menu): a link, Close or Escape closes it; the
 *  caller puts focus back on the button that opened it. */
export function MenuSheet({ open, onClose: close }: { open: boolean; onClose: () => void }) {
  const w = useShellWords()
  const { pathname } = useLocation()
  const me = useMe().data
  const places = MENU.filter((m) => m.key !== 'diary' || me?.diary_enabled)
  const items = me?.is_admin
    ? [...places, { to: '/admin', key: 'admin' as const, on: () => false }]
    : places
  return (
    <Modal open={open} label={w('menu')} onClose={close} side>
      <div className="min-h-full bg-paper px-(--gutter) pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))] font-serif text-ink">
        <div className="flex items-center justify-between border-b border-ink pb-2">
          <p className="t-caps text-soft">{w('menu')}</p>
          <button type="button" onClick={close} className={cn('t-ui min-h-11 px-2', FOCUS)}>
            {w('close')}
          </button>
        </div>
        <ul className="divide-y divide-rule">
          {items.map((m) => {
            const here = m.on(pathname)
            return (
              <li key={m.key}>
                <Link
                  to={m.to}
                  onClick={close}
                  aria-current={here ? 'page' : undefined}
                  className={cn(
                    't-body flex min-h-12 items-center',
                    here ? 'font-semibold text-ink' : 'text-soft hover:text-ink',
                    FOCUS,
                  )}
                >
                  {w(m.key)}
                </Link>
              </li>
            )
          })}
          <li>
            <button
              type="button"
              onClick={() => void signOut()}
              className={cn('t-body flex min-h-12 w-full items-center text-vermilion', FOCUS)}
            >
              {w('signOut')}
            </button>
          </li>
        </ul>
      </div>
    </Modal>
  )
}
