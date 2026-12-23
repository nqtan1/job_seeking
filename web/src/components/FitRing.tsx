import { useT } from '@/i18n'

/** A fit score (0-100) as a small conic ring with the number inside. Green from 75, amber below. */
export function FitRing({ value, size = 46 }: { value: number; size?: number }) {
  const t = useT()
  const v = Math.max(0, Math.min(100, Math.round(value)))
  const tone = v >= 75 ? 'var(--color-success)' : 'var(--color-warning)'
  return (
    <span
      role="img"
      aria-label={t('ui.fit_aria', { value: v })}
      className="grid shrink-0 place-items-center rounded-full"
      style={{
        width: size,
        height: size,
        background: `conic-gradient(${tone} ${v}%, var(--color-border) 0)`,
      }}
    >
      <span
        aria-hidden
        className="grid place-items-center rounded-full bg-card text-xs font-bold tabular-nums"
        style={{ width: size - 10, height: size - 10 }}
      >
        {v}
        {size >= 40 && '%'}
      </span>
    </span>
  )
}
