import type { ReactNode } from 'react'
import { cn } from 'cn'

const GROUP = {
  research: 'text-group-research',
  job: 'text-group-job',
  personal: 'text-group-personal',
  learning: 'text-group-learning',
}

/** The small caps label above a title, in a group's colour when it names one. */
export function Kicker({
  group,
  className,
  children,
}: {
  group?: keyof typeof GROUP
  className?: string
  children: ReactNode
}) {
  return <p className={cn('t-caps', group ? GROUP[group] : 'text-soft', className)}>{children}</p>
}
