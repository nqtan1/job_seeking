import { Check, TriangleAlert } from 'lucide-react'
import { PANEL } from '@/lib/ui'
import { cn } from 'cn'

const ICON = { success: Check, warning: TriangleAlert, danger: TriangleAlert }
const COLOR = { success: 'text-success', warning: 'text-warning', danger: 'text-destructive' }

/** A titled card of short points (strengths, gaps, missing requirements); nothing when empty. */
export function Points(p: { title: string; items: string[]; tone: keyof typeof ICON }) {
  const Icon = ICON[p.tone]
  if (p.items.length === 0) return null
  return (
    <section className={cn(PANEL, 'space-y-2')}>
      <h3 className="font-semibold">
        {p.title} <span className="font-normal text-muted-foreground">· {p.items.length}</span>
      </h3>
      <ul className="space-y-1.5 text-sm">
        {p.items.map((i) => (
          <li key={i} className="flex gap-2">
            <Icon className={`mt-0.5 size-4 shrink-0 ${COLOR[p.tone]}`} aria-hidden />
            {i}
          </li>
        ))}
      </ul>
    </section>
  )
}
