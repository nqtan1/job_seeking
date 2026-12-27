import { Split, SCROLL, Workspace } from '@/components/Workspace'
import { useState } from 'react'
import { Link } from 'react-router'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { Kicker } from '@/components/type/Kicker'
import { Rule } from '@/components/type/Rule'
import { useApplications } from '@/features/tracker/api'
import { needsAttention } from '@/features/tracker/attention'
import { useMe } from '@/lib/me'
import { useAssistantLines, useToday } from '@/lib/inbox'
import { useSearchState } from '@/lib/useSearchState'
import { cn } from 'cn'
import { useTelegramLinked } from './api'
import { Detail, Row } from './InboxItem'
import { FILTERS, FOCUS, type Filter, inboxItems, shows } from './lib'
import { useInboxText } from './messages'

const KEYS = ['show', 'item'] as const

/** `/inbox` (Daybook): reviews waiting for you (flows and agent sessions), run results and reminders,
 *  filtered by `?show=`; the chosen one (`?item=`) opens on the right. */
export function InboxPage() {
  const me = useMe()
  if (me.isPending) return null
  return <Board studio={!!me.data?.helpers_enabled} chief={!!me.data?.chief_enabled} />
}

function Board({ studio, chief }: { studio: boolean; chief: boolean }) {
  const t = useInboxText()
  const [s, set] = useSearchState(KEYS)
  const [notice, setNotice] = useState(false)
  const needs = useToday((today) => today.needs_you)
  const lines = useAssistantLines()
  const apps = useApplications()
  const loading = needs.isPending || lines.isPending || apps.isPending
  const error = needs.error ?? lines.error
  // applications that could not be read: the reminder stays
  const todo = !apps.data || needsAttention(apps.data).length > 0
  const items = inboxItems(needs.data ?? [], lines.data ?? [], todo)
  const filter: Filter = (FILTERS as readonly string[]).includes(s.show)
    ? (s.show as Filter)
    : 'all'
  const shown = items.filter((i) => shows(filter, i))
  const chosen = items.find((i) => i.id === s.item)
  const done = () => {
    setNotice(true)
    set({ item: '' })
  }
  return (
    <Workspace className="gap-6">
      <header className="shrink-0">
        <Kicker>{t('inbox.title')}</Kicker>
        <h1 className="t-display-m">{t('inbox.title')}</h1>
        <p className="t-note">{t('inbox.lead')}</p>
        {studio && <TelegramNote />}
        {chief && lines.id && <ChatLink id={lines.id} />}
      </header>
      <Rule kind="double" className="shrink-0" />
      <Split cols="lg:grid-cols-[10rem_minmax(0,5fr)_minmax(0,6fr)]">
        <nav aria-label={t('inbox.filters')}>
          <ul className="flex flex-wrap gap-x-5 lg:block">
            {FILTERS.map((f) => (
              <li key={f}>
                <button
                  type="button"
                  aria-pressed={f === filter}
                  onClick={() => set({ show: f === 'all' ? '' : f })}
                  className={cn(
                    't-body flex min-h-11 w-full items-center justify-between gap-3 rounded-(--control-radius) text-left',
                    FOCUS,
                    f === filter ? 'font-semibold text-ink' : 'text-soft hover:text-ink',
                  )}
                >
                  <span>{t(`inbox.filter.${f}`)}</span>
                  <span className="t-ui tabular-nums">
                    {items.filter((i) => shows(f, i)).length}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </nav>
        <section aria-label={t('inbox.index')} className={cn(SCROLL, 'lg:pr-2')}>
          {error ? (
            <ErrorMessage error={error} />
          ) : loading ? (
            <ListSkeleton />
          ) : shown.length === 0 ? (
            <p className="t-note">
              {t('inbox.empty')} {t('inbox.empty_hint')}
            </p>
          ) : (
            <ul className="divide-y divide-rule border-y border-ink">
              {shown.map((i) => (
                <li key={i.id}>
                  <Row
                    item={i}
                    here={i.id === s.item}
                    onOpen={() => {
                      setNotice(false)
                      set({ item: i.id })
                    }}
                  />
                </li>
              ))}
            </ul>
          )}
        </section>
        <div className={cn(SCROLL, 'lg:pr-2', chosen && 'max-lg:order-first')}>
          {notice && (
            <p role="status" className="t-ui mb-3 font-semibold text-ink">
              {t('inbox.decided')}
            </p>
          )}
          {chosen ? (
            <Detail key={chosen.id} item={chosen} onDone={done} />
          ) : s.item && !loading ? (
            <p className="t-note">{t('inbox.gone')}</p>
          ) : (
            !notice && <p className="t-note">{t('inbox.pick')}</p>
          )}
        </div>
      </Split>
    </Workspace>
  )
}

/** The same conversation as a chat (ADR 0090): it can be continued there. */
function ChatLink({ id }: { id: string }) {
  const t = useInboxText()
  return (
    <Link
      to={`/chat/${id}`}
      className={cn('t-ui text-vermilion underline underline-offset-2', FOCUS)}
    >
      {t('inbox.chat')}
    </Link>
  )
}

/** Where the inbox also goes: the linked Telegram chat, or the way to link one. */
function TelegramNote() {
  const t = useInboxText()
  const linked = useTelegramLinked(true).data
  if (linked == null) return null
  return linked ? (
    <p className="t-ui text-soft">{t('inbox.telegram_on')}</p>
  ) : (
    <p className="t-ui text-soft">
      {t('inbox.telegram_off')}{' '}
      <Link
        to="/tools?connect=telegram"
        className={cn('text-vermilion underline underline-offset-2', FOCUS)}
      >
        {t('inbox.telegram_link')}
      </Link>
    </p>
  )
}
