import { BookmarkPlus, X } from 'lucide-react'
import { useState } from 'react'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useMe } from '@/lib/me'
import { useSetJobViews } from '@/features/settings/api'
import { useT } from '@/i18n'
import type { SearchParams } from './api'
import { type Filters, RANGES, type Range, type Status, STATUSES } from './offers'

/** A saved view is a small string map on the account (at most 8 keys of 100 chars, 20 views). */
type Saved = Record<string, string>
export type View = { params?: SearchParams; f: Filters }
const FLAGS = ['recent', 'remote', 'fit70'] as const
const MAX_VIEWS = 20

function toSaved(name: string, { params, f }: View): Saved {
  const all = {
    name,
    query: params?.query,
    department: params?.department,
    contract_type: params?.contract_type,
    contract: f.contract,
    status: f.status,
    range: f.range === 'all' ? undefined : f.range,
    flags: FLAGS.filter((k) => f[k]).join(','),
  }
  return Object.fromEntries(
    Object.entries(all).flatMap(([k, v]) => (v ? [[k, v.slice(0, 100)]] : [])),
  )
}

function fromSaved(v: Saved): View {
  const flags = (v.flags ?? '').split(',')
  const { query, department, contract_type } = v
  return {
    params: query || department || contract_type ? { query, department, contract_type } : undefined,
    f: {
      contract: v.contract || undefined,
      status: STATUSES.includes(v.status as Status) ? (v.status as Status) : undefined,
      range: RANGES.includes(v.range as Range) ? (v.range as Range) : undefined,
      ...Object.fromEntries(FLAGS.map((k) => [k, flags.includes(k) || undefined])),
    },
  }
}

/** Same filters and search, whatever the name. */
const sameAs = (a: Saved, b: Saved) => {
  const key = (s: Saved) =>
    JSON.stringify(
      Object.entries(s)
        .filter(([k]) => k !== 'name')
        .sort(),
    )
  return key(a) === key(b)
}

/** Saved views as chips: "Save this view" names the current search + filters; a click applies one. */
export function SavedViews({ current, onApply }: { current: View; onApply: (v: View) => void }) {
  const t = useT()
  const views = (useMe().data?.job_views ?? []).filter((v) => v.name)
  const setViews = useSetJobViews()
  const [naming, setNaming] = useState(false)
  const now = toSaved('', current)
  const save = (name: string) => {
    setViews.mutate([...views.filter((v) => v.name !== name), toSaved(name, current)])
    setNaming(false)
  }
  return (
    <div role="group" aria-label={t('jobs.views')} className="flex flex-wrap items-center gap-1.5">
      {views.map((v) => (
        <span key={v.name} className="inline-flex items-center">
          <Button
            size="sm"
            variant="outline"
            className="rounded-l-full rounded-r-none aria-pressed:border-primary aria-pressed:text-primary"
            aria-pressed={sameAs(v, now)}
            onClick={() => onApply(fromSaved(v))}
          >
            {v.name}
          </Button>
          <Button
            size="icon-sm"
            variant="outline"
            className="-ml-px rounded-l-none rounded-r-full"
            aria-label={t('jobs.remove_view', { name: v.name })}
            onClick={() => setViews.mutate(views.filter((x) => x.name !== v.name))}
          >
            <X aria-hidden />
          </Button>
        </span>
      ))}
      <ErrorMessage error={setViews.error} />
      {naming ? (
        <Input
          autoFocus
          maxLength={60}
          className="h-8 w-44 text-sm"
          aria-label={t('jobs.view_name')}
          placeholder={t('jobs.view_name')}
          onBlur={() => setNaming(false)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setNaming(false)
            if (e.key === 'Enter' && e.currentTarget.value.trim())
              save(e.currentTarget.value.trim())
          }}
        />
      ) : (
        <Button
          size="sm"
          variant="ghost"
          disabled={views.length >= MAX_VIEWS}
          onClick={() => setNaming(true)}
        >
          <BookmarkPlus data-icon="inline-start" aria-hidden />
          {t('jobs.save_view')}
        </Button>
      )}
    </div>
  )
}
