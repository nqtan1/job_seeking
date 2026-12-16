import { ArrowLeft } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { usePageLook } from '@/lib/pageLook'
import { cn } from 'cn'

type Props = {
  title: string
  description?: string
  /** A "back to list" link shown above the title. */
  back?: { to: string; label: string }
  /** Buttons on the right of the title; they wrap under it on a phone. One primary at most. */
  actions?: ReactNode
  /** Full width workspace (split panes, kanban, editor), with a header sticky from md up; default is a 72rem column. */
  wide?: boolean
  children: ReactNode
}

/** Every screen: a big title (landing-like), then the content. Header and content share one container,
 *  so their left edges always line up. */
export function Page({ title, description, back, actions, wide, children }: Props) {
  if (usePageLook() === 'daybook')
    return (
      <div className="space-y-6">
        <header className="flex flex-wrap items-end gap-x-4 gap-y-3">
          <div className="min-w-0 basis-full sm:flex-1 sm:basis-0">
            {back && (
              <Link
                to={back.to}
                className="t-ui mb-1 inline-flex min-h-6 items-center gap-1 rounded-(--control-radius) text-soft outline-offset-2 hover:text-ink focus-visible:outline-2 focus-visible:outline-vermilion"
              >
                <ArrowLeft className="size-3.5" aria-hidden />
                {back.label}
              </Link>
            )}
            <h1 className="t-display-m text-balance">{title}</h1>
            {description && <p className="t-note max-w-2xl">{description}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
        {children}
      </div>
    )
  const box = cn('mx-auto w-full px-4 sm:px-6 lg:px-8', wide ? 'max-w-none' : 'max-w-6xl')
  return (
    <div data-wide={wide || undefined} className="flex min-h-full flex-col">
      <header className={cn(wide && 'bg-background/85 backdrop-blur md:sticky md:top-0 md:z-10')}>
        <div className={cn(box, 'flex flex-wrap items-end gap-x-4 gap-y-3 pt-6 pb-2 sm:pt-8')}>
          <div className="min-w-0 basis-full sm:flex-1 sm:basis-0">
            {back && (
              <Link
                to={back.to}
                className="mb-1 flex min-h-6 w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
              >
                <ArrowLeft className="size-3.5" />
                {back.label}
              </Link>
            )}
            <h1 className="text-2xl font-semibold tracking-tight text-balance sm:text-[1.75rem]">
              {title}
            </h1>
            {description && (
              <p className="mt-1 max-w-2xl text-sm text-muted-foreground sm:text-base">
                {description}
              </p>
            )}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      </header>
      <div className={cn(box, 'flex-1 animate-in space-y-8 py-6 duration-200 fade-in')}>
        {children}
      </div>
    </div>
  )
}
