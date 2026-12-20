import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { LanguageSelect } from '@/components/LanguageSelect'
import { Rule } from '@/components/type/Rule'
import { APP_NAME } from '@/lib/brand'
import { cn } from 'cn'
import { PUBLIC_FRAME, PUBLIC_SKIN } from './lib'

/** Paper page with the masthead of the app (wordmark left, language and an action right) and a double rule. */
export function PublicFrame({
  action,
  className,
  children,
}: {
  action?: ReactNode
  className?: string
  children: ReactNode
}) {
  return (
    <div className={cn('flex min-h-dvh flex-col', PUBLIC_SKIN, className)}>
      <header className="pt-[max(0.75rem,env(safe-area-inset-top))]">
        <div className={cn(PUBLIC_FRAME, 'flex items-center gap-4 py-2')}>
          <Link
            to="/"
            className="font-display text-2xl text-ink outline-offset-2 focus-visible:outline-2 focus-visible:outline-vermilion"
          >
            {APP_NAME}
          </Link>
          <div className="ml-auto flex items-center gap-3 font-ui text-[13px]">
            <div className="w-32">
              <LanguageSelect id="public-language" />
            </div>
            {action}
          </div>
        </div>
        <div className={PUBLIC_FRAME}>
          <Rule kind="ink" />
          <Rule kind="double" className="mt-1" />
        </div>
      </header>
      {children}
    </div>
  )
}
