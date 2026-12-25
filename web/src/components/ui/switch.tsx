import { cn } from 'cn'

const FOCUS = 'outline-offset-2 focus-visible:outline-2 focus-visible:outline-vermilion'

/** On or off, at once. Name it with `aria-label` or `aria-labelledby`. */
export function Switch({
  on,
  onChange,
  disabled,
  ...aria
}: {
  id?: string
  on: boolean
  onChange: (v: boolean) => void
  disabled?: boolean
  'aria-label'?: string
  'aria-labelledby'?: string
  'aria-invalid'?: boolean
  'aria-describedby'?: string
}) {
  return (
    <button
      {...aria}
      type="button"
      role="switch"
      aria-checked={on}
      aria-disabled={disabled} // not `disabled`: that would drop the keyboard focus
      onClick={() => !disabled && onChange(!on)}
      className={cn(
        // the finger's target is larger than the drawing
        'relative h-5 w-9 shrink-0 rounded-full p-0.5 transition-colors duration-(--motion-quick) after:absolute after:-inset-2 aria-disabled:opacity-60',
        on ? 'bg-ink' : 'bg-rule',
        FOCUS,
      )}
    >
      <span
        className={cn(
          'block size-4 rounded-full bg-paper transition-transform duration-(--motion-quick)',
          on && 'translate-x-4',
        )}
      />
    </button>
  )
}
