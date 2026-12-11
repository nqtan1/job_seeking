import { FileText, MessageSquare } from 'lucide-react'
import { NavLink } from 'react-router'
import { useChats } from '@/features/coach/api'
import { useJobs } from '@/features/job-search/api'
import { useLetters } from '@/features/letters/api'
import { useT } from '@/i18n'
import { cn } from 'cn'

const active = ({ isActive }: { isActive: boolean }) =>
  cn(
    'flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm transition-colors',
    isActive ? 'bg-accent font-medium text-primary' : 'hover:bg-accent/60',
  )

const norm = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()

/** Same employer, same hue. The text mixes with currentColor so it stays readable in dark mode. */
function CompanyChip({ name }: { name: string }) {
  let h = 0
  for (const ch of norm(name)) h = (h * 31 + ch.charCodeAt(0)) % 360
  return (
    <span
      className="max-w-24 shrink-0 truncate rounded px-1.5 text-[10px] leading-4"
      style={{
        background: `hsl(${h} 70% 50% / 0.15)`,
        color: `color-mix(in oklab, hsl(${h} 70% 50%) 60%, currentColor)`,
      }}
    >
      {name}
    </span>
  )
}

type Item = { key: string; to: string; label: string; at: number; company?: string; chat: boolean }
const DAYS = ['day_today', 'day_yesterday', 'day_week', 'day_earlier'] as const

/** Local calendar-day bucket: 0 today, 1 yesterday, 2 within 7 days, 3 earlier. */
function bucket(at: number, now = new Date()) {
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const diff = Math.round((day(now) - day(new Date(at))) / 864e5)
  return diff <= 0 ? 0 : diff === 1 ? 1 : diff < 7 ? 2 : 3
}

/** Recent chats and letters, grouped by day. */
export function Recent() {
  const t = useT()
  const chats = useChats().data?.slice(0, 8)
  const letters = useLetters().data?.slice(0, 5)
  const jobs = useJobs().data
  // Company comes from the cached jobs list: no extra request per item.
  const companyFor = (id: string | null) => {
    const j = id ? jobs?.find((x) => x.id === id) : undefined
    return j?.data.company.name?.trim() || undefined
  }
  const items: Item[] = [
    ...(chats ?? []).map((c) => ({
      key: `c${c.id}`,
      to: `/chat/${c.id}`,
      label: c.title ?? t('nav.new_chat'),
      at: Date.parse(c.updated_at),
      company: companyFor(c.job_id),
      chat: true,
    })),
    ...(letters ?? []).map((l) => ({
      key: `l${l.id}`,
      to: `/letters/${l.id}`,
      label: l.content.subject || t('nav.untitled_letter'),
      at: Date.parse(l.updated_at),
      company: companyFor(l.job_id),
      chat: false,
    })),
  ].sort((a, b) => b.at - a.at)
  if (items.length === 0) return null
  return (
    <nav aria-label={t('nav.recent')}>
      {DAYS.map((d, i) => {
        const group = items.filter((it) => bucket(it.at) === i)
        if (group.length === 0) return null
        return (
          <section key={d} aria-label={t(`nav.${d}`)}>
            <p className="px-2 pt-3 pb-1 text-xs font-medium text-muted-foreground">
              {t(`nav.${d}`)}
            </p>
            {group.map((it) => (
              <NavLink key={it.key} to={it.to} className={active}>
                {it.chat ? (
                  <MessageSquare className="size-4 shrink-0 opacity-60" />
                ) : (
                  <FileText className="size-4 shrink-0 opacity-60" />
                )}
                <span className="min-w-0 flex-1 truncate">{it.label}</span>
                {it.company && <CompanyChip name={it.company} />}
              </NavLink>
            ))}
          </section>
        )
      })}
    </nav>
  )
}
