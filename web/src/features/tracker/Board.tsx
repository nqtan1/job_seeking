import { useState } from 'react'
import { useT } from '@/i18n'
import { cn } from 'cn'
import { StatusBadge } from '@/components/StatusBadge'
import type { Application, Status } from './api'
import { ApplicationCard } from './ApplicationCard'
import type { Attention } from './attention'
import { COLUMNS, DOT, STATUS_KEY } from './constants'

/**
 * Desktop: columns side by side, scrolling in both axes under sticky headers.
 * Phone: one list, the non-empty stages stacked (same DOM, CSS decides).
 */
export function Board({
  apps,
  attention,
  onOpen,
  onDrop,
}: {
  apps: Application[]
  attention: Map<string, Attention>
  onOpen: (id: string) => void
  onDrop: (status: Status, id: string) => void
}) {
  const t = useT()
  const [over, setOver] = useState<Status>()
  return (
    <div className="space-y-3 md:flex md:max-h-[calc(100dvh-17rem)] md:min-h-80 md:snap-x md:gap-3 md:space-y-0 md:overflow-auto md:pr-12 md:pb-2 md:[mask-image:linear-gradient(to_right,black_calc(100%-3rem),transparent)]">
      {COLUMNS.map((status) => {
        const label = t(STATUS_KEY[status])
        const items = apps.filter((a) => a.status === status)
        return (
          <section
            key={status}
            aria-label={label}
            onDragOver={(e) => {
              e.preventDefault()
              setOver(status)
            }}
            onDragLeave={() => setOver(undefined)}
            onDrop={(e) => {
              setOver(undefined)
              onDrop(status, e.dataTransfer.getData('text/plain'))
            }}
            className={cn(
              'rounded-xl bg-muted/50 transition-colors md:w-72 md:shrink-0 md:snap-start',
              items.length === 0 && 'hidden md:block',
              over === status && 'bg-accent ring-2 ring-primary/40',
            )}
          >
            <h2 className="flex items-center gap-2 rounded-t-xl bg-muted px-3 py-2 text-sm font-semibold md:sticky md:top-0 md:z-[1]">
              <span className={cn('size-2 rounded-full', DOT[status])} aria-hidden />
              {label}
              <StatusBadge tone="outline" className="bg-background px-1.5">
                {items.length}
              </StatusBadge>
            </h2>
            <ul className="space-y-2 p-2">
              {items.map((a) => (
                <ApplicationCard
                  key={a.id}
                  app={a}
                  attention={attention.get(a.id)}
                  onOpen={() => onOpen(a.id)}
                />
              ))}
            </ul>
            {items.length === 0 && (
              <p className="px-3 pb-4 text-center text-xs text-muted-foreground">
                {t('tracker.board.empty', { label })}
              </p>
            )}
          </section>
        )
      })}
    </div>
  )
}
