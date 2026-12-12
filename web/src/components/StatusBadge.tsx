import type { ReactNode } from 'react'
import { PILL } from '@/lib/ui'
import { cn } from 'cn'

const BASE =
  'inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium'
const TONES = {
  neutral: cn(BASE, 'bg-muted text-muted-foreground'),
  info: cn(BASE, 'bg-accent text-accent-foreground'),
  success: cn(BASE, 'bg-success/15 text-success'),
  warning: cn(BASE, 'bg-warning/15 text-warning'),
  danger: cn(BASE, 'bg-destructive/10 text-destructive'),
  /** The landing's quiet bordered pill: labels, versions, skills, counts. */
  outline: PILL,
} as const

/** The one pill of the app. */
export function StatusBadge({
  tone = 'neutral',
  className,
  children,
}: {
  tone?: keyof typeof TONES
  className?: string
  children: ReactNode
}) {
  return <span className={cn(TONES[tone], className)}>{children}</span>
}
