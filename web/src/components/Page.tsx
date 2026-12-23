import { ArrowLeft } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'

type Props = {
  title: string
  description?: string
  /** A "back to list" link shown above the title. */
  back?: { to: string; label: string }
  /** Buttons on the right of the title; they wrap under it on a phone. One primary at most. */
  actions?: ReactNode
  children: ReactNode
  /** A workspace screen (the shell's fill list): the header stays, the content scrolls under it. */
  fill?: boolean
}

/** A screen built before the Daybook: its display title (and back link, actions), then the content,
 *  inside the shell's frame. */
export function Page({ title, description, back, actions, children, fill }: Props) {
  return (
    <div className={fill ? 'flex flex-col gap-4 pane:h-full pane:min-h-0' : 'space-y-4'}>
      <header className="flex shrink-0 flex-wrap items-end gap-x-4 gap-y-2">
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
          {description && <p className="t-note max-w-[70ch]">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </header>
      {fill ? (
        <div className="min-h-0 flex-1 space-y-4 pane:overflow-y-auto lg:pr-2">{children}</div>
      ) : (
        children
      )}
    </div>
  )
}
