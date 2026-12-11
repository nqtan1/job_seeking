import { cn } from 'cn'

/** A thin bar. Give `value` (0-100) when the progress is known; leave it out for an
 *  indeterminate bar that only says "working" (it never claims a number it does not have). */
export function ProgressBar({
  label,
  value,
  className,
}: {
  label: string
  value?: number
  className?: string
}) {
  const v = value === undefined ? undefined : Math.max(0, Math.min(100, Math.round(value)))
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={v === undefined ? undefined : 0}
      aria-valuemax={v === undefined ? undefined : 100}
      aria-valuenow={v}
      className={cn('h-1.5 overflow-hidden rounded-full bg-border', className)}
    >
      {v === undefined ? (
        <div className="h-full w-1/3 rounded-full bg-primary motion-safe:animate-[indeterminate_1.6s_ease-in-out_infinite]" />
      ) : (
        <div
          className="h-full rounded-full bg-primary transition-[width]"
          style={{ width: `${v}%` }}
        />
      )}
    </div>
  )
}
