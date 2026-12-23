import { SearchX } from 'lucide-react'
import type { KeyboardEvent } from 'react'
import { Link } from 'react-router'
import { cn } from 'cn'
import { MenuButton } from '@/components/ContextMenu'
import { type ContextMenuApi, useContextMenu } from '@/components/contextMenu'
import { EmptyState } from '@/components/EmptyState'
import { FitRing } from '@/components/FitRing'
import { StatusBadge } from '@/components/StatusBadge'
import { Button } from '@/components/ui/button'
import { NativeSelect } from '@/components/ui/native-select'
import { useI18n, useT } from '@/i18n'
import { relTime } from '@/lib/time'
import { OfferMenu } from './OfferMenu'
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

function OfferItem({
  o,
  selected,
  onSelect,
  fromRadar,
  menu,
}: ItemProps & { o: Offer; menu: ContextMenuApi<Offer> }) {
  const { t, locale } = useI18n()
  const on = o.key === selected
  return (
    <li
      {...menu.rowProps(o)}
      className={cn(
        'group flex items-center gap-2 border-b border-l-2 px-2 py-1.5',
        on ? 'border-l-primary bg-accent/60' : 'border-l-transparent hover:bg-muted/40',
      )}
    >
      {o.fit && <FitRing value={o.fit.score} size={34} />}
      {/* the title keeps 12rem: the labels go under it when both do not fit */}
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
        <button
          type="button"
          data-offer={o.key}
          aria-pressed={on}
          onClick={() => onSelect(o.key)}
          className="min-w-0 flex-[1_1_12rem] rounded-md text-left focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          <span className="block truncate text-sm font-medium">{o.title}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {metaLine(o, o.posted ? [relTime(o.posted, locale)] : []) || t('jobs.company_unset')}
          </span>
        </button>
        <RiskBadge offer={o} />
        {o.job && fromRadar.has(o.job.id) && (
          <StatusBadge tone="info">{t('jobs.from_radar')}</StatusBadge>
        )}
        {o.job && !o.fit && (
          <Link
            to={`/jobs/${o.job.id}/fit`}
            className="shrink-0 text-xs font-medium text-primary underline-offset-4 hover:underline"
          >
            {t('jobs.check_my_fit')}
          </Link>
        )}
      </div>
      <MenuButton menu={menu} target={o} />
    </li>
  )
}

/** Arrow up/down move the selection (and focus) between the rows of the list. */
function moveWithArrows(e: KeyboardEvent<HTMLUListElement>, select: (key: string) => void) {
  const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
  if (!step) return
  const rows = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-offer]')]
  const next = rows[rows.indexOf(document.activeElement as HTMLButtonElement) + step]
  if (!next) return
  e.preventDefault()
  next.focus()
  select(next.dataset.offer!)
}

/** The offers pane: a fit ring only when a fit exists, else "Check my fit" for a saved job.
 *  Grouped: one titled list per employer. */
function Offers({
  offers,
  grouped,
  onClear,
  menu,
  ...item
}: ItemProps & {
  offers: Offer[]
  grouped?: boolean
  onClear?: () => void
  menu: ContextMenuApi<Offer>
}) {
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
      <ul
        aria-label={t('jobs.offers')}
        className="border-t"
        onKeyDown={(e) => moveWithArrows(e, item.onSelect)}
      >
        {offers.map((o) => (
          <OfferItem key={o.key} o={o} menu={menu} {...item} />
        ))}
      </ul>
    )
  return (
    <ul
      aria-label={t('jobs.offers')}
      className="space-y-3"
      onKeyDown={(e) => moveWithArrows(e, item.onSelect)}
    >
      {byCompany(offers).map((g) => {
        const name = g.label || t('jobs.unknown_employer')
        return (
          <li key={g.key} className="space-y-2">
            <h3 className="text-xs font-semibold">
              {name} <span className="font-normal text-muted-foreground">({g.offers.length})</span>
            </h3>
            <ul aria-label={name} className="border-t">
              {g.offers.map((o) => (
                <OfferItem key={o.key} o={o} menu={menu} {...item} />
              ))}
            </ul>
          </li>
        )
      })}
    </ul>
  )
}

/** The offers pane with its right-click menu (and the hint that says so). */
export function OfferList(
  props: ItemProps & { offers: Offer[]; grouped?: boolean; onClear?: () => void },
) {
  const t = useT()
  const menu = useContextMenu<Offer>()
  return (
    <>
      {props.offers.length > 0 && <p className="t-note mb-1">{t('menu.hint')}</p>}
      <Offers {...props} menu={menu} />
      <OfferMenu menu={menu} onOpen={props.onSelect} />
    </>
  )
}
