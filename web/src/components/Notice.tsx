import { ChevronDown, CircleAlert, Info, X } from 'lucide-react'
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { useT } from '@/i18n'
import { cn } from 'cn'

// The same words asked for by several blocks (the server is down) show once; closed, they stay
// closed until every block that asked for them is over it.
const asked = new Map<string, { ids: string[]; closed: boolean }>()
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
const subscribe = (cb: () => void) => (listeners.add(cb), () => void listeners.delete(cb))

function ask(key: string, id: string) {
  const entry = asked.get(key) ?? { ids: [], closed: false }
  asked.set(key, { ...entry, ids: [...entry.ids, id] })
  emit()
  return () => {
    const now = asked.get(key)
    const ids = now?.ids.filter((i) => i !== id) ?? []
    if (now && ids.length > 0) asked.set(key, { ...now, ids })
    else asked.delete(key)
    emit()
  }
}

function close(key: string) {
  const entry = asked.get(key)
  if (entry) asked.set(key, { ...entry, closed: true })
  emit()
}

/** Where notices stack: over the page, or inside the open dialog (a modal hides all that is not in it). */
function stackFor(from: Element): Element {
  const root = from.closest('dialog') ?? document.body
  const found = [...root.children].find((c) => c.hasAttribute('data-notices'))
  if (found) return found
  const stack = document.createElement('div')
  stack.setAttribute('data-notices', '')
  stack.className =
    'pointer-events-none fixed inset-x-3 top-[max(0.5rem,env(safe-area-inset-top))] z-50 flex flex-col items-end gap-2 sm:left-auto sm:w-96'
  root.append(stack)
  return stack
}

/** A problem or a limit, said over the page: it takes no room in it, so no block moves. With `fix`,
 *  a click on the words opens how to solve it. */
export function Notice({
  id: key,
  alert,
  fix,
  open,
  children,
}: {
  /** The same id shows once, whoever asks. */
  id: string
  alert?: boolean
  fix?: ReactNode
  /** The fix is open from the start. */
  open?: boolean
  children: ReactNode
}) {
  const t = useT()
  const id = useId()
  const anchor = useRef<HTMLSpanElement>(null)
  const [stack, setStack] = useState<Element | null>(null)
  useLayoutEffect(() => {
    if (anchor.current) setStack(stackFor(anchor.current))
  }, [])
  useLayoutEffect(() => ask(key, id), [key, id])
  const mine = useSyncExternalStore(subscribe, () => {
    const entry = asked.get(key)
    return !!entry && !entry.closed && entry.ids[0] === id
  })
  if (!stack) return <span ref={anchor} hidden /> // before the first paint: finds its dialog
  if (!mine) return null
  const Icon = alert ? CircleAlert : Info
  const words = (
    <>
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 break-words">{children}</span>
    </>
  )
  return createPortal(
    <div
      role={alert ? 'alert' : 'status'}
      // a portal's clicks still reach the block that asked for it
      onClick={(e) => e.stopPropagation()}
      className={cn(
        'pointer-events-auto flex w-full items-start gap-1 rounded-(--control-radius) border bg-sheet p-1.5 pl-3 font-ui text-sm shadow-lg motion-safe:animate-in motion-safe:fade-in',
        alert ? 'border-destructive text-destructive' : 'border-rule text-ink',
      )}
    >
      {fix ? (
        <details className="group min-w-0 flex-1 py-1" open={open}>
          <summary className="flex cursor-pointer list-none items-start gap-2 [&::-webkit-details-marker]:hidden">
            {words}
            <span className="flex shrink-0 items-center text-xs underline">
              {t('fix.how')}
              <ChevronDown className="size-4 group-open:rotate-180" aria-hidden />
            </span>
          </summary>
          <div className="mt-2 max-h-[40dvh] space-y-2 overflow-y-auto border-t border-rule pt-2 text-ink">
            {fix}
          </div>
        </details>
      ) : (
        <p className="flex min-w-0 flex-1 items-start gap-2 py-1">{words}</p>
      )}
      <button
        type="button"
        aria-label={t('fix.close')}
        onClick={() => close(key)}
        className="grid size-7 shrink-0 place-items-center rounded-(--control-radius) text-soft hover:text-ink focus-visible:outline-2 focus-visible:outline-vermilion pointer-coarse:size-11"
      >
        <X className="size-4" aria-hidden />
      </button>
    </div>,
    stack,
  )
}
