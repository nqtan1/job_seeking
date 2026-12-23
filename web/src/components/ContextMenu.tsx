import { MoreHorizontal } from 'lucide-react'
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { cn } from 'cn'
import { useT } from '@/i18n'
import { type ContextMenuApi, type MenuItem, only } from './contextMenu'

const ITEM =
  't-ui flex min-h-9 w-full items-center justify-between gap-3 px-3 text-left outline-none focus-visible:bg-ink/10 hover:bg-ink/5 aria-disabled:cursor-not-allowed aria-disabled:text-soft'

/** The right-click menu (role=menu): arrows, Home/End, Enter/Space, Esc (focus back on the row),
 *  click outside, resize, and a scroll of what is under it close it. Opens at the pointer, kept inside the viewport. */
export function ContextMenu<T>({ menu, items }: { menu: ContextMenuApi<T>; items: MenuItem[] }) {
  const { state, close } = menu
  const ref = useRef<HTMLDivElement>(null)
  const [asking, setAsking] = useState('')
  const pos = state?.pos
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !pos) return
    const { width, height } = el.getBoundingClientRect()
    el.style.left = `${Math.max(4, Math.min(pos.x, window.innerWidth - width - 4))}px`
    // above the phone's bottom bar (hidden on a desktop: its top is then 0)
    const bar = document.querySelector('[data-phone-bar]')?.getBoundingClientRect().top
    el.style.top = `${Math.max(4, Math.min(pos.y, (bar || window.innerHeight) - height - 4))}px`
    el.querySelector<HTMLElement>('[role=menuitem]:not([aria-disabled])')?.focus({
      preventScroll: true,
    })
  }, [pos])
  useEffect(() => {
    if (!pos) return
    const out = (e: Event) => !ref.current?.contains(e.target as Node) && close()
    const away = () => close()
    // a list that scrolls elsewhere (the chat follows its reply) leaves the menu alone
    const scrolled = (e: Event) => {
      const r = e.target instanceof Element && e.target.getBoundingClientRect()
      if (r && (pos.x < r.left || pos.x > r.right || pos.y < r.top || pos.y > r.bottom)) return
      close()
    }
    document.addEventListener('pointerdown', out, true)
    window.addEventListener('resize', away)
    window.addEventListener('scroll', scrolled, true)
    return () => {
      document.removeEventListener('pointerdown', out, true)
      window.removeEventListener('resize', away)
      window.removeEventListener('scroll', scrolled, true)
      setAsking('')
    }
  }, [pos, close])
  if (!pos) return null
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>('[role=menuitem]')]
    const at = all.indexOf(document.activeElement as HTMLElement)
    const go = (n: number) => {
      e.preventDefault()
      all[(n + all.length) % all.length]?.focus()
    }
    if (e.key === 'ArrowDown') go(at + 1)
    else if (e.key === 'ArrowUp') go(at < 0 ? -1 : at - 1)
    else if (e.key === 'Home') go(0)
    else if (e.key === 'End') go(-1)
    else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      close(true)
    } else if (e.key === 'Tab') close()
  }
  const pick = (it: MenuItem) => {
    if (it.disabledReason) return
    if (it.confirmLabel && asking !== it.id) return setAsking(it.id)
    close(true)
    it.onSelect()
  }
  return createPortal(
    <div
      ref={ref}
      role="menu"
      style={{ left: pos.x, top: pos.y }}
      onKeyDown={keys}
      onContextMenu={(e) => e.preventDefault()}
      className="fixed z-50 min-w-52 max-w-[calc(100vw-1rem)] rounded-(--control-radius) border border-rule bg-sheet py-1 text-ink shadow-lg"
    >
      {items.map((it) => (
        <div key={it.id}>
          {it.separator && <div role="separator" className="my-1 border-t border-rule" />}
          <button
            type="button"
            role="menuitem"
            aria-disabled={it.disabledReason ? true : undefined}
            className={cn(ITEM, it.destructive && 'text-destructive')}
            onClick={() => pick(it)}
          >
            <span>{it.confirmLabel && asking === it.id ? it.confirmLabel : it.label}</span>
            {it.disabledReason && <span className="text-xs">{it.disabledReason}</span>}
          </button>
        </div>
      ))}
    </div>,
    document.body,
  )
}

/** The usual menu of a saved thing: Open, the list's own items, then Delete (it asks first). */
export function RowMenu<T>({
  menu,
  onOpen,
  onDelete,
  askDelete,
  extra = [],
}: {
  menu: ContextMenuApi<T>
  onOpen: (target: T) => void
  onDelete: (target: T) => void
  /** Replaces "Confirm: delete" when more than the row itself goes. */
  askDelete?: string
  extra?: MenuItem[]
}) {
  const t = useT()
  const target = menu.state?.target
  return (
    <ContextMenu
      menu={menu}
      items={only([
        target && { id: 'open', label: t('menu.open'), onSelect: () => onOpen(target) },
        ...extra,
        target && {
          id: 'delete',
          label: t('menu.delete'),
          confirmLabel: askDelete ?? t('menu.delete_ask'),
          destructive: true,
          separator: true,
          onSelect: () => onDelete(target),
        },
      ])}
    />
  )
}

/** The visible alternative to the right click: shown on touch screens and on a focused row. */
export function MenuButton<T>({
  menu,
  target,
  children,
}: {
  menu: ContextMenuApi<T>
  target: T
  children?: ReactNode
}) {
  const t = useT()
  return (
    <button
      type="button"
      aria-label={t('menu.more')}
      {...menu.triggerProps(target)}
      className="inline-flex size-9 shrink-0 items-center justify-center rounded-(--control-radius) text-soft opacity-0 outline-offset-2 hover:text-ink focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-vermilion group-focus-within:opacity-100 pointer-coarse:opacity-100"
    >
      {children ?? <MoreHorizontal className="size-4" aria-hidden />}
    </button>
  )
}
