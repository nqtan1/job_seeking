import { cn } from 'cn'
import { Check, X, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { useT } from '@/i18n'

/** One thing the person may choose for the message: a pill in the box, always in sight, that opens a
 *  list in place. Every choice is described here and drawn the same way below. */
export type Option = {
  id: string
  icon: LucideIcon
  label: string
  /** On the pill while nothing is chosen. */
  rest: string
  /** On the pill once something is; '' = nothing chosen. */
  value: string
  clear: () => void
  note?: string
  /** One of a list (picking closes it), or a body of its own when several may be ticked. */
  items?: { id: string; name: string; note?: string }[]
  chosen?: string
  onPick?: (id: string) => void
  body?: ReactNode
}

/** The pills: all in sight, on a second line when the box is narrow, never cut to nothing. */
export function OptionPills(p: {
  options: Option[]
  view: string
  panel: string
  disabled: boolean
  show: (id: string) => void
}) {
  const t = useT()
  return (
    <div className="@container relative shrink-0 p-1">
      <div className="flex flex-wrap gap-1.5">
        {p.options.map(({ id, icon: Icon, label, rest, value, clear }) => {
          const text = value || rest
          return (
            <span
              key={id}
              className={cn(
                't-ui inline-flex items-center rounded-full border transition-colors',
                value ? 'border-ink/30 bg-paper' : 'border-rule text-soft',
                p.view === id && 'border-vermilion text-ink',
              )}
            >
              <button
                type="button"
                aria-label={text === label ? label : `${label}: ${text}`}
                aria-expanded={p.view === id}
                aria-controls={p.panel}
                title={value || undefined}
                disabled={p.disabled}
                className={cn(
                  'flex min-h-8 min-w-0 items-center gap-1.5 rounded-full pl-2.5 -outline-offset-2 hover:text-vermilion disabled:opacity-50 pointer-coarse:min-h-11',
                  !value && 'pr-3',
                )}
                onClick={() => p.show(p.view === id ? '' : id)}
              >
                <Icon className={cn('size-3.5 shrink-0', value && 'text-vermilion')} aria-hidden />
                <span className="max-w-48 truncate @max-sm:max-w-22">{text}</span>
              </button>
              {value && (
                <button
                  type="button"
                  aria-label={t('ui.remove', { name: value })}
                  disabled={p.disabled}
                  className="grid min-h-8 w-7 shrink-0 place-items-center rounded-full -outline-offset-2 hover:text-vermilion disabled:opacity-50 pointer-coarse:min-h-11 pointer-coarse:w-9"
                  onClick={(e) => {
                    ;(e.currentTarget.previousElementSibling as HTMLElement).focus() // the cross goes away
                    clear()
                  }}
                >
                  <X className="size-3.5" aria-hidden />
                </button>
              )}
            </span>
          )
        })}
      </div>
    </div>
  )
}

/** The list of the pill that was tapped. */
export function OptionList(p: { option: Option; disabled: boolean; done: () => void }) {
  const { label, note, items, chosen, onPick, body } = p.option
  return (
    <section
      aria-label={label}
      className="transition duration-150 starting:-translate-y-1 starting:opacity-0"
    >
      {note && <p className="t-note pt-2">{note}</p>}
      {items && (
        <ul className="relative max-h-60 divide-y divide-rule overflow-y-auto">
          {items.map((i) => (
            <li key={i.id}>
              <button
                type="button"
                aria-pressed={i.id === chosen}
                disabled={p.disabled}
                className="t-ui flex min-h-11 w-full items-center gap-3 text-left -outline-offset-2 hover:text-vermilion disabled:opacity-50"
                onClick={() => {
                  onPick?.(i.id)
                  p.done()
                }}
              >
                <Check
                  className={cn('size-4 shrink-0 text-vermilion', i.id !== chosen && 'invisible')}
                  aria-hidden
                />
                <span className="min-w-0 truncate">{i.name}</span>{' '}
                {i.note && (
                  <span className="t-note ml-auto max-w-1/2 shrink-0 truncate pr-0.5 pl-2">
                    {i.note}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
      {body}
    </section>
  )
}
