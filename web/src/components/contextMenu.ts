import {
  type KeyboardEvent,
  type MouseEvent,
  type TouchEvent,
  useCallback,
  useRef,
  useState,
} from 'react'

export type MenuItem = {
  id: string
  label: string
  onSelect: () => void
  /** Destructive: the first activation asks (the label becomes `confirmLabel`), the second runs. */
  confirmLabel?: string
  destructive?: boolean
  /** Why the item cannot be used now; it stays visible but inert. */
  disabledReason?: string
  /** A rule above this item. */
  separator?: boolean
}

type Pos = { x: number; y: number }
/** The target stays after closing (a handler run from the menu keeps its hooks' arguments). */
export type MenuState<T> = { target: T; pos: Pos | null } | null

// ponytail: one open menu at a time, kept in a module variable (no provider needed).
let closeOthers: (() => void) | null = null

const LONG_PRESS_MS = 500
const NATIVE = 'input,textarea,select,[contenteditable]:not([contenteditable="false"])'

/** The browser keeps its own menu where copy/paste matters: fields, selected text, Shift+click. */
function wantsNative(e: MouseEvent) {
  const el = e.target
  return (
    e.shiftKey ||
    (el instanceof Element && !!el.closest(NATIVE)) ||
    !!window.getSelection()?.toString()
  )
}

/** State of the one context menu of a list or a row. `rowProps(target)` goes on each row (right
 *  click, Shift+F10 / ContextMenu key, long press on touch); `triggerProps(target)` goes on the
 *  visible "..." button. Render `<ContextMenu menu={menu} items={...} />` once. */
export function useContextMenu<T>(same: (a: T, b: T) => boolean = Object.is) {
  const [state, setState] = useState<MenuState<T>>(null)
  const back = useRef<HTMLElement | null>(null)
  const timer = useRef(0)
  const longPressed = useRef(false)
  const start = useRef<Pos>({ x: 0, y: 0 })

  const close = useCallback((restore = false) => {
    setState((s) => s && { ...s, pos: null })
    closeOthers = null
    if (restore && back.current?.isConnected) back.current.focus()
  }, [])
  const open = (target: T, pos: Pos, from: HTMLElement | null) => {
    closeOthers?.()
    closeOthers = () => setState((s) => s && { ...s, pos: null })
    back.current = from
    setState({ target, pos })
  }
  const stopPress = () => window.clearTimeout(timer.current)
  const rowProps = (target: T) => ({
    onContextMenu: (e: MouseEvent<HTMLElement>) => {
      if (wantsNative(e)) return
      e.preventDefault()
      open(target, { x: e.clientX, y: e.clientY }, null)
    },
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return
      if (e.target instanceof Element && e.target.closest(NATIVE)) return
      e.preventDefault()
      const r = e.currentTarget.getBoundingClientRect()
      open(target, { x: r.left + 16, y: r.bottom }, e.target as HTMLElement)
    },
    onTouchStart: (e: TouchEvent<HTMLElement>) => {
      const t = e.touches[0]
      longPressed.current = false
      start.current = { x: t.clientX, y: t.clientY }
      stopPress()
      timer.current = window.setTimeout(() => {
        longPressed.current = true
        open(target, start.current, null)
      }, LONG_PRESS_MS)
    },
    onTouchMove: (e: TouchEvent<HTMLElement>) => {
      const t = e.touches[0]
      if (Math.hypot(t.clientX - start.current.x, t.clientY - start.current.y) > 10) stopPress()
    },
    onTouchEnd: (e: TouchEvent<HTMLElement>) => {
      stopPress()
      if (longPressed.current) e.preventDefault() // the lift must not also click the row
    },
    onTouchCancel: stopPress,
  })
  const triggerProps = (target: T) => ({
    'aria-haspopup': 'menu' as const,
    'aria-expanded': !!state?.pos && same(state.target, target),
    onClick: (e: MouseEvent<HTMLElement>) => {
      const r = e.currentTarget.getBoundingClientRect()
      open(target, { x: r.left, y: r.bottom }, e.currentTarget)
    },
  })
  return { state, close, rowProps, triggerProps }
}

export type ContextMenuApi<T> = ReturnType<typeof useContextMenu<T>>

/** Copy to the clipboard (a menu item), then say so. Silent if the browser refuses. */
export function copyText(text: string, done: () => void) {
  void navigator.clipboard?.writeText(text).then(done, () => undefined)
}

/** http(s) only: links from third parties are never opened with another scheme. */
export const safeUrl = (u: string | null | undefined) => (u && /^https?:\/\//i.test(u) ? u : null)

/** Items built with `cond && {...}`: keep the real ones. */
export const only = (xs: (MenuItem | false | null | undefined | '')[]): MenuItem[] =>
  xs.filter((i): i is MenuItem => !!i)
