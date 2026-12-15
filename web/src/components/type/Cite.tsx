import { cn } from 'cn'

const MARK =
  'mx-0.5 rounded-(--control-radius) bg-mark px-1 align-super font-ui text-[11px] font-semibold text-ink'

/** A numbered citation mark. With `onOpen` it is a button (jump to the source); without, plain text. */
export function Cite({
  n,
  label,
  onOpen,
}: {
  n: number
  /** Accessible name, e.g. "Source 2: Job ad" (translated by the caller). */
  label: string
  onOpen?: () => void
}) {
  if (!onOpen)
    return (
      <sup className={MARK} title={label}>
        {n}
      </sup>
    )
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={label}
      className={cn(
        MARK,
        'cursor-pointer outline-offset-2 hover:bg-vermilion hover:text-sheet focus-visible:outline-2 focus-visible:outline-vermilion',
      )}
    >
      {n}
    </button>
  )
}
