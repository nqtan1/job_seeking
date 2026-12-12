import { Briefcase, MessageSquare, Plus } from 'lucide-react'
import { useState } from 'react'
import { Link, NavLink } from 'react-router'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { buttonVariants } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import { relTime, when } from '@/lib/time'
import { cn } from 'cn'
import { useChats } from './api'

/** The chats, newest first, beside the open one (wide screens; a phone has the sidebar's Recent). */
export function ChatList() {
  const { t, locale } = useI18n()
  const chats = useChats()
  const [now] = useState(Date.now)
  return (
    <aside
      aria-label={t('coach.chats')}
      className="hidden w-72 shrink-0 flex-col border-r bg-muted/20 lg:flex"
    >
      <div className="flex shrink-0 items-center justify-between gap-2 px-4 pt-6 pb-2 sm:pt-8">
        <h2 className="text-sm font-semibold">{t('coach.chats')}</h2>
        <Link to="/chat" className={buttonVariants({ size: 'sm', variant: 'outline' })}>
          <Plus /> {t('nav.new_chat')}
        </Link>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {chats.isPending ? (
          <ListSkeleton rows={3} />
        ) : chats.error ? (
          <ErrorMessage error={chats.error} />
        ) : chats.data.length === 0 ? (
          <p className="px-2 py-3 text-sm text-muted-foreground">{t('coach.chats_empty')}</p>
        ) : (
          <ul className="space-y-0.5">
            {chats.data.map((c) => (
              <li key={c.id}>
                <NavLink
                  to={`/chat/${c.id}`}
                  className={({ isActive }) =>
                    cn(
                      'flex items-center gap-2 rounded-lg px-2 py-2 text-sm transition-colors',
                      isActive ? 'bg-accent font-medium text-primary' : 'hover:bg-accent/60',
                    )
                  }
                >
                  {c.job_id ? (
                    <Briefcase className="size-4 shrink-0 opacity-60" aria-hidden />
                  ) : (
                    <MessageSquare className="size-4 shrink-0 opacity-60" aria-hidden />
                  )}
                  <span className="min-w-0 flex-1 truncate">{c.title ?? t('nav.new_chat')}</span>
                  <time
                    dateTime={c.updated_at}
                    title={when(c.updated_at, locale)}
                    className="shrink-0 text-xs text-muted-foreground"
                  >
                    {relTime(c.updated_at, locale, now, true)}
                  </time>
                </NavLink>
              </li>
            ))}
          </ul>
        )}
      </div>
    </aside>
  )
}
