import { ArrowRight } from 'lucide-react'
import { cn } from 'cn'

const DOTS = {
  neutral: 'bg-muted-foreground',
  info: 'bg-primary',
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-destructive',
} as const

export type ChainStep = { label: string; tone?: keyof typeof DOTS }

/** A flow as a row of chips joined by arrows; wraps on narrow screens. A list for screen readers. */
export function FlowChain({ steps, className }: { steps: ChainStep[]; className?: string }) {
  return (
    <ol className={cn('flex flex-wrap items-center gap-1.5', className)}>
      {steps.map((s, i) => (
        <li key={i} className="flex items-center gap-1.5">
          {i > 0 && <ArrowRight aria-hidden className="size-3.5 text-muted-foreground" />}
          <span className="inline-flex items-center gap-1.5 rounded-lg border bg-background px-2 py-1 text-xs font-medium">
            <span aria-hidden className={cn('size-2 rounded-full', DOTS[s.tone ?? 'neutral'])} />
            {s.label}
          </span>
        </li>
      ))}
    </ol>
  )
}
