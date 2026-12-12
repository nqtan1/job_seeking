import { SearchX } from 'lucide-react'
import { Link } from 'react-router'
import { cn } from 'cn'
import { EmptyState } from '@/components/EmptyState'
import { FitRing } from '@/components/FitRing'
import { StatusBadge } from '@/components/StatusBadge'
import { Button } from '@/components/ui/button'
import { NativeSelect } from '@/components/ui/native-select'
import { useT } from '@/i18n'
import {
  byCompany,
  chipsFor,
  type Filters,
  metaLine,
  type Offer,
  RANGES,
  type Range,
  riskOf,
  statusCount,
  STATUSES,
} from './offers'

const RISK_TONE = { low: 'success', check: 'warning' } as const

/** The risk pill, only for an offer with a fit analysis (nothing is guessed without one). */
export function RiskBadge({ offer }: { offer: Offer }) {
  const t = useT()
  const risk = riskOf(offer)
  if (!risk) return null
  return (
    <StatusBadge tone={RISK_TONE[risk.level]}>
      {risk.level === 'low' ? t('jobs.risk_low') : t('jobs.risk_check', { count: risk.count })}
    </StatusBadge>
  )
}

/** Client-side chips on the loaded offers; each toggles, a contract or status chip replaces
 *  another. Status chips (saved jobs) show their count; one that matches nothing is hidden. */
export function FilterChips({
  offers,
  f,
  setF,
}: {
  offers: Offer[]
  f: Filters
  setF: (f: Filters) => void
}) {
  const t = useT()
  const c = chipsFor(offers)
  const chip = (key: string, label: string, on: boolean, next: Filters) => (
    <Button
      key={key}
      size="sm"
      variant="outline"
      className="rounded-full aria-pressed:border-primary aria-pressed:bg-accent aria-pressed:text-primary"
      aria-pressed={on}
      onClick={() => setF(next)}
    >
      {label}
    </Button>
  )
  return (
    <div role="group" aria-label={t('jobs.filters')} className="flex flex-wrap gap-2">
      {c.contracts.map((k) =>
        chip(`c:${k}`, k, f.contract === k, { ...f, contract: f.contract === k ? undefined : k }),
      )}
      {c.recent && chip('recent', t('jobs.f_recent'), !!f.recent, { ...f, recent: !f.recent })}
      {c.remote && chip('remote', t('jobs.f_remote'), !!f.remote, { ...f, remote: !f.remote })}
      {c.fit70 && chip('fit70', t('jobs.f_fit'), !!f.fit70, { ...f, fit70: !f.fit70 })}
      {STATUSES.map((s) => {
        const n = statusCount(offers, s)
        const on = f.status === s
        return (
          (n > 0 || on) &&
          chip(`s:${s}`, `${t(`jobs.s_${s}`)} (${n})`, on, { ...f, status: on ? undefined : s })
        )
      })}
      <NativeSelect
        size="sm"
        aria-label={t('jobs.range_label')}
        value={f.range ?? 'all'}
        onChange={(e) => setF({ ...f, range: e.target.value as Range })}
      >
        {RANGES.map((r) => (
          <option key={r} value={r}>
            {t('jobs.range_label')}: {t(`jobs.range_${r}`)}
          </option>
        ))}
      </NativeSelect>
    </div>
  )
}

type ItemProps = {
  selected: string | undefined
  onSelect: (key: string) => void
  fromRadar: Set<string>
}

function OfferItem({ o, selected, onSelect, fromRadar }: ItemProps & { o: Offer }) {
  const t = useT()
  return (
    <li
      className={cn(
        'flex items-center gap-3 rounded-xl border bg-card p-3 shadow-panel',
        o.key === selected && 'ring-2 ring-primary/40',
      )}
    >
      {o.fit && <FitRing value={o.fit.score} />}
      <button
        type="button"
        aria-pressed={o.key === selected}
        onClick={() => onSelect(o.key)}
        className="min-w-0 flex-1 space-y-1 rounded-md text-left focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        <span className="line-clamp-2 font-medium">{o.title}</span>
        <span className="block truncate text-sm text-muted-foreground">
          {metaLine(o) || t('jobs.company_unset')}
        </span>
        <span className="flex flex-wrap gap-1.5">
          <RiskBadge offer={o} />
          {o.job && fromRadar.has(o.job.id) && (
            <StatusBadge tone="info">{t('jobs.from_radar')}</StatusBadge>
          )}
        </span>
      </button>
      {o.job && !o.fit && (
        <Link
          to={`/jobs/${o.job.id}/fit`}
          className="shrink-0 text-sm font-medium text-primary underline-offset-4 hover:underline"
        >
          {t('jobs.check_my_fit')}
        </Link>
      )}
    </li>
  )
}

/** The offers pane: a fit ring only when a fit exists, else "Check my fit" for a saved job.
 *  Grouped: one titled list per employer. */
export function OfferList({
  offers,
  grouped,
  onClear,
  ...item
}: ItemProps & { offers: Offer[]; grouped?: boolean; onClear?: () => void }) {
  const t = useT()
  if (offers.length === 0)
    return (
      <EmptyState
        icon={SearchX}
        title={t('jobs.no_match')}
        description={t('jobs.no_match_desc')}
        action={
          onClear && (
            <Button size="sm" variant="outline" onClick={onClear}>
              {t('jobs.clear_filters')}
            </Button>
          )
        }
      />
    )
  if (!grouped)
    return (
      <ul aria-label={t('jobs.offers')} className="space-y-2">
        {offers.map((o) => (
          <OfferItem key={o.key} o={o} {...item} />
        ))}
      </ul>
    )
  return (
    <ul aria-label={t('jobs.offers')} className="space-y-4">
      {byCompany(offers).map((g) => {
        const name = g.label || t('jobs.unknown_employer')
        return (
          <li key={g.key} className="space-y-2">
            <h3 className="text-sm font-semibold">
              {name} <span className="font-normal text-muted-foreground">({g.offers.length})</span>
            </h3>
            <ul aria-label={name} className="space-y-2">
              {g.offers.map((o) => (
                <OfferItem key={o.key} o={o} {...item} />
              ))}
            </ul>
          </li>
        )
      })}
    </ul>
  )
}
