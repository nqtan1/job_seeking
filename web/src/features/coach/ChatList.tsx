import { Briefcase, MessageSquare } from 'lucide-react'
import { useState } from 'react'
import { NavLink } from 'react-router'
import { MenuButton } from '@/components/ContextMenu'
import { useContextMenu } from '@/components/contextMenu'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { Kicker } from '@/components/type/Kicker'
import { useI18n } from '@/i18n'
import { useMe } from '@/lib/me'
import { relTime, when } from '@/lib/time'
import { cn } from 'cn'
import { useChats } from './api'
import { ChatMenu, type ChatTarget } from './ChatMenu'

/** The chats, newest first: one line each with its date. Beside the chat on wide screens, in a
 *  drawer below. */
export function ChatList({ onPick }: { onPick?: () => void } = {}) {
  const { t, locale } = useI18n()
  const chats = useChats()
  // the Assistant conversation is listed only when it is also the chief's (ADR 0090)
  const chief = !!useMe().data?.chief_enabled
  const list = chats.data?.filter((c) => chief || c.kind !== 'assistant') ?? []
  const menu = useContextMenu<ChatTarget>()
  const [now] = useState(Date.now)
  return (
    <div className="space-y-2">
      <Kicker>{t('coach.chats')}</Kicker>
      {chats.isPending ? (
        <ListSkeleton rows={3} />
      ) : chats.error ? (
        <ErrorMessage error={chats.error} />
      ) : list.length === 0 ? (
        <p className="t-note">{t('coach.chats_empty')}</p>
      ) : (
        <ul className="divide-y divide-rule border-y border-rule">
          {list.map((c) => (
            <li
              key={c.id}
              {...(c.kind === 'assistant' ? {} : menu.rowProps(c))}
              className="group flex items-center"
            >
              <NavLink
                to={`/chat/${c.id}`}
                onClick={onPick}
                className={({ isActive }) =>
                  cn(
                    't-ui flex min-w-0 flex-1 items-center gap-2 px-1 py-2 hover:text-vermilion',
                    isActive && 'font-semibold text-vermilion',
                  )
                }
              >
                {c.job_id ? (
                  <Briefcase className="size-3.5 shrink-0 text-soft" aria-hidden />
                ) : (
                  <MessageSquare className="size-3.5 shrink-0 text-soft" aria-hidden />
                )}
                <span className="min-w-0 flex-1 truncate">
                  {c.kind === 'assistant' ? t('coach.title') : (c.title ?? t('nav.new_chat'))}
                </span>
                <time
                  dateTime={c.updated_at}
                  title={when(c.updated_at, locale)}
                  className="shrink-0 text-xs text-soft"
                >
                  {relTime(c.updated_at, locale, now, true)}
                </time>
              </NavLink>
              {c.kind !== 'assistant' && <MenuButton menu={menu} target={c} />}
            </li>
          ))}
        </ul>
      )}
      <ChatMenu menu={menu} onPick={onPick} />
    </div>
  )
}
