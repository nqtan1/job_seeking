import { MessageSquare } from 'lucide-react'
import { NavLink } from 'react-router'
import { useChats } from '@/features/coach/api'
import { useJobs } from '@/features/job-search/api'
import { useT } from '@/i18n'
import { cn } from 'cn'

const active = ({ isActive }: { isActive: boolean }) =>
  cn(
    'flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm transition-colors',
    isActive ? 'bg-accent font-medium text-primary' : 'text-foreground/80 hover:bg-accent/60',
  )

const DAYS = ['day_today', 'day_yesterday', 'day_week', 'day_earlier'] as const

/** Local calendar-day bucket: 0 today, 1 yesterday, 2 within 7 days, 3 earlier. */
function bucket(at: number, now = new Date()) {
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const diff = Math.round((day(now) - day(new Date(at))) / 864e5)
  return diff <= 0 ? 0 : diff === 1 ? 1 : diff < 7 ? 2 : 3
}

/** Recent chats, grouped by day. The open one is lit with `aria-current="true"`: the Ask row
 *  already carries the page's `aria-current="page"`. */
export function Recent() {
  const t = useT()
  const jobs = useJobs().data
  // Company comes from the cached jobs list: no extra request per item.
  const companyFor = (id: string | null) => {
    const j = id ? jobs?.find((x) => x.id === id) : undefined
    return j?.data.company.name?.trim() || undefined
  }
  const items = (useChats().data ?? []).slice(0, 8).map((c) => ({
    key: c.id,
    to: `/chat/${c.id}`,
    label: c.title ?? t('nav.new_chat'),
    at: Date.parse(c.updated_at),
    company: companyFor(c.job_id),
  }))
  if (items.length === 0) return null
  return (
    <nav aria-label={t('nav.chats')}>
      {DAYS.map((d, i) => {
        const group = items.filter((it) => bucket(it.at) === i)
        if (group.length === 0) return null
        return (
          <section key={d} aria-label={t(`nav.${d}`)}>
            <p className="px-2 pt-4 pb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
              {t(`nav.${d}`)}
            </p>
            {group.map((it) => (
              <NavLink key={it.key} to={it.to} className={active} aria-current="true">
                <MessageSquare className="size-4 shrink-0 opacity-50" />
                <span className="min-w-0 flex-1 truncate">
                  {it.label}
                  {it.company && <span className="text-muted-foreground"> – {it.company}</span>}
                </span>
              </NavLink>
            ))}
          </section>
        )
      })}
    </nav>
  )
}
