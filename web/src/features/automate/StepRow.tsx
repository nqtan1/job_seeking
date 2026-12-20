import type { DragEventHandler, ReactNode } from 'react'
import { useI18n } from '@/i18n'
import { reasonText } from '@/lib/reasons'
import type { RunStep } from '@/lib/useRunEvents'
import { cn } from 'cn'
import { useAutomateText } from './messages'

const STATE = {
  running: 'text-vermilion',
  waiting: 'text-group-personal',
  ok: 'text-group-job',
  failed: 'text-vermilion',
} as const

const GAP = {
  before: 'before:absolute before:inset-x-0 before:-top-1.5 before:h-0.5 before:bg-vermilion',
  after: 'after:absolute after:inset-x-0 after:-bottom-1.5 after:h-0.5 after:bg-vermilion',
}

/** One step of the list: its number, kind and name, its live state in a run (a running step
 *  pulses, unless motion is reduced), its problems, and what waits for the person below it. */
export function StepRow({
  n,
  kind,
  title,
  live,
  review,
  selected,
  problems,
  onSelect,
  handle,
  gap,
  onDragOver,
  onDrop,
  children,
}: {
  n: number | null
  kind: string
  title: string
  live?: RunStep
  review: boolean
  selected: boolean
  problems: string[]
  onSelect?: () => void
  /** The grip to drag the step by. */
  handle?: ReactNode
  /** A drop line above (`before`) or below (`after`) this row. */
  gap?: 'before' | 'after' | null
  onDragOver?: DragEventHandler<HTMLLIElement>
  onDrop?: DragEventHandler<HTMLLIElement>
  children?: ReactNode
}) {
  const t = useAutomateText()
  const { lang } = useI18n()
  const state = live?.state
  const word =
    state === 'waiting'
      ? review
        ? t('a.st.waiting')
        : t('a.st.wait')
      : state && t(`a.st.${state}`)
  const head = (
    <>
      <span className="flex items-baseline gap-3">
        {n !== null && <span className="t-display-m text-vermilion">{n}</span>}
        <span className="t-caps text-soft">{kind}</span>
        <span className="flex-1" />
        {word && (
          <span aria-live="polite" className={cn('t-ui font-semibold', STATE[state!])}>
            {word}
          </span>
        )}
      </span>
      <span className="t-body block font-semibold">{title}</span>
    </>
  )
  return (
    <li
      onDragOver={onDragOver}
      onDrop={onDrop}
      className={cn(
        'relative',
        gap && GAP[gap],
        'after:absolute after:inset-x-0 after:-bottom-1.5 after:h-0.5 after:bg-vermilion',
        'rounded-(--control-radius) border border-rule bg-sheet px-4 py-2 transition-colors duration-(--motion-base)',
        selected && 'shadow-[inset_3px_0_0_var(--vermilion)]',
        state === 'running' && 'border-vermilion motion-safe:animate-pulse',
        state === 'waiting' && 'border-group-personal',
        state === 'ok' && 'border-ink',
      )}
    >
      <div className="flex items-start gap-2">
        {handle}
        <div className="min-w-0 flex-1">
          {onSelect ? (
            <button
              type="button"
              aria-pressed={selected}
              onClick={onSelect}
              className="block w-full text-left outline-offset-2 focus-visible:outline-2 focus-visible:outline-vermilion"
            >
              {head}
            </button>
          ) : (
            head
          )}
          {state === 'failed' && live && (
            <p className="t-ui text-vermilion">{reasonText(live.reason, lang)}</p>
          )}
          {problems.map((p) => (
            <p key={p} className="t-ui text-vermilion">
              {p}
            </p>
          ))}
          {children}
        </div>
      </div>
    </li>
  )
}
