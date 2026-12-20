import { STEP_MIME } from './lib'
import { useAutomateText } from './messages'

const GRIP =
  'min-h-11 min-w-8 cursor-grab select-none rounded-(--control-radius) text-soft outline-offset-2 hover:text-ink focus-visible:outline-2 focus-visible:outline-vermilion aria-pressed:text-vermilion'

/** The handle of a step: drag it, or Space to lift, arrows to move (each move is announced),
 *  Space to drop, Escape to put it back where it was. */
export function Grip(p: {
  id: string
  n: number
  of: number
  lifted: boolean
  onLift: (on: boolean) => void
  onMove: (to: number) => void
  onCancel: () => void
  say: (text: string) => void
}) {
  const t = useAutomateText()
  const key = (e: React.KeyboardEvent) => {
    const arrow = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0
    if (e.key === ' ') {
      p.onLift(!p.lifted)
      p.say(p.lifted ? t('a.dropped', p.n) : t('a.lifted', p.n))
    } else if (p.lifted && e.key === 'Escape') {
      e.stopPropagation()
      p.onCancel()
      p.onLift(false)
      p.say(t('a.cancelled'))
    } else if (p.lifted && arrow) {
      const to = p.n - 1 + arrow
      if (to >= 0 && to < p.of) {
        p.onMove(to)
        p.say(t('a.moved', to + 1))
      }
    } else return
    e.preventDefault()
  }
  return (
    <button
      type="button"
      draggable
      data-grip={p.id}
      aria-pressed={p.lifted}
      aria-label={t('a.grip', p.n)}
      className={GRIP}
      onDragStart={(e) => {
        e.dataTransfer.setData(STEP_MIME, p.id)
        e.dataTransfer.effectAllowed = 'move'
        const li = e.currentTarget.closest('li')
        if (li) e.dataTransfer.setDragImage(li, 16, 16)
      }}
      onBlur={() => p.lifted && p.onLift(false)}
      onKeyDown={key}
    >
      <span aria-hidden>⠿</span>
    </button>
  )
}
