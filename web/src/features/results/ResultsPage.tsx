import { FolderOpen, Search } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, Navigate } from 'react-router'
import { cn } from 'cn'
import { EmptyState } from '@/components/EmptyState'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Page } from '@/components/Page'
import { ListSkeleton } from '@/components/Skeleton'
import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import { useMe } from '@/features/settings/api'
import { registerMessages, useI18n } from '@/i18n'
import { results } from '@/i18n/messages/results'
import { track } from '@/lib/analytics'
import { when } from '@/lib/time'
import {
  type Folder,
  type ResultItem,
  type Selection,
  useFolders,
  useNote,
  useResults,
} from './api'

registerMessages(results) // with this lazy chunk, before the page renders

type Entry = { key: string; sel: Selection; label: string; count?: number; depth: number }

/** The folder tree, flattened: All, each kind, and one subfolder per flow under flow results. */
function entries(folders: Folder[], t: ReturnType<typeof useI18n>['t']): Entry[] {
  const out: Entry[] = [
    { key: 'all', sel: { kind: 'all' }, label: t('results.folder.all'), depth: 0 },
  ]
  for (const f of folders) {
    out.push({
      key: f.kind,
      sel: { kind: f.kind },
      label: t(`results.folder.${f.kind}`),
      count: f.count,
      depth: 0,
    })
    for (const s of f.flows ?? [])
      out.push({
        key: s.flow_id,
        sel: { kind: f.kind, flowId: s.flow_id },
        label: s.name,
        count: s.count,
        depth: 1,
      })
  }
  return out
}

function Item({ item }: { item: ResultItem }) {
  const { t, locale } = useI18n()
  const [reading, setReading] = useState(false)
  const note = item.kind === 'notes'
  return (
    <li className="space-y-2 rounded-lg border p-3">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{item.title || '—'}</p>
          {item.subtitle && !reading && (
            <p className={cn('text-sm text-muted-foreground', item.link && 'truncate')}>
              {item.subtitle}
            </p>
          )}
          <p className="text-xs text-muted-foreground">{when(item.created_at, locale)}</p>
        </div>
        {item.link && (
          <Link to={item.link} className={buttonVariants({ size: 'sm', variant: 'outline' })}>
            {t('results.open')}
          </Link>
        )}
        {note && (
          <Button
            size="sm"
            variant="outline"
            aria-expanded={reading}
            onClick={() => setReading(!reading)}
          >
            {t(reading ? 'results.hide' : 'results.read')}
          </Button>
        )}
      </div>
      {reading && <NoteBody id={item.id} />}
    </li>
  )
}

/** A kept note in full (Results shows a preview; notes have no page of their own). */
function NoteBody({ id }: { id: string }) {
  const note = useNote(id)
  if (note.error) return <ErrorMessage error={note.error} />
  if (!note.data) return <ListSkeleton rows={1} />
  return <p className="text-sm whitespace-pre-wrap">{note.data.body}</p>
}

/** The folders: a select on a phone, a tree from md up. */
function Folders(props: {
  tree: Entry[]
  current: string
  onPick: (key: string) => void
  label: string
}) {
  const { tree, current, onPick, label } = props
  return (
    <>
      <NativeSelect
        className="w-full md:hidden"
        aria-label={label}
        value={current}
        onChange={(e) => onPick(e.target.value)}
      >
        {tree.map((e) => (
          <option key={e.key} value={e.key}>
            {`${e.depth ? '— ' : ''}${e.label}${e.count === undefined ? '' : ` (${e.count})`}`}
          </option>
        ))}
      </NativeSelect>
      <nav aria-label={label} className="hidden md:block">
        <ul className="space-y-1">
          {tree.map((e) => (
            <li key={e.key}>
              <button
                type="button"
                aria-current={e.key === current ? 'true' : undefined}
                onClick={() => onPick(e.key)}
                className={cn(
                  'flex w-full items-center justify-between rounded-md px-3 py-1.5 text-left text-sm hover:bg-accent',
                  e.depth && 'pl-7',
                  e.key === current && 'bg-accent font-medium',
                )}
              >
                <span className="truncate">{e.label}</span>
                {e.count !== undefined && <span className="text-muted-foreground">{e.count}</span>}
              </button>
            </li>
          ))}
        </ul>
      </nav>
    </>
  )
}

export function ResultsPage() {
  const { t } = useI18n()
  const me = useMe()
  const folders = useFolders()
  useEffect(() => track('results_opened'), [])
  // the folder lives in the URL (?folder=) so back and refresh keep it; replaceState, not a
  // router navigation: nothing to re-render or abort (AGENTS §8)
  const [key, setKey] = useState(
    () => new URLSearchParams(window.location.search).get('folder') ?? 'all',
  )
  const pick = (k: string) => {
    setKey(k)
    const url = new URL(window.location.href)
    if (k === 'all') url.searchParams.delete('folder')
    else url.searchParams.set('folder', k)
    window.history.replaceState(window.history.state, '', url)
  }
  const [query, setQuery] = useState('')
  const [q, setQ] = useState('') // what was searched: the query once typing pauses
  useEffect(() => {
    const id = setTimeout(() => setQ(query.trim()), 300)
    return () => clearTimeout(id)
  }, [query])
  const tree = entries(folders.data ?? [], t)
  const current = tree.find((e) => e.key === key) ?? tree[0]
  const list = useResults(current.sel, q)

  if (me.data && !me.data.results_enabled) return <Navigate to="/" replace />
  const total = (folders.data ?? []).reduce((n, f) => n + f.count, 0)
  const shown = (list.data?.pages ?? []).flat()

  return (
    <Page title={t('results.title')} description={t('results.lead')} wide>
      {folders.isPending ? (
        <ListSkeleton />
      ) : folders.error ? (
        <ErrorMessage error={folders.error} />
      ) : total === 0 ? (
        <EmptyState
          icon={FolderOpen}
          title={t('results.empty.title')}
          description={t('results.empty.text')}
          action={
            <Link to="/automations" className={buttonVariants()}>
              {t('results.empty.action')}
            </Link>
          }
        />
      ) : (
        <div className="grid gap-6 md:grid-cols-[16rem_1fr]">
          <Folders tree={tree} current={current.key} onPick={pick} label={t('results.folders')} />
          <section className="min-w-0 space-y-3">
            {current.sel.kind === 'flow_runs' && (
              <p className="text-sm text-muted-foreground">{t('results.flow_runs.hint')}</p>
            )}
            <div className="relative">
              <Search className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                className="pl-8"
                type="search"
                aria-label={t('results.search')}
                placeholder={t('results.search')}
                maxLength={100}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            {list.isPending ? (
              <ListSkeleton />
            ) : list.error ? (
              <ErrorMessage error={list.error} />
            ) : shown.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('results.no_match')}</p>
            ) : (
              <ul className="space-y-2">
                {shown.map((i) => (
                  <Item key={`${i.kind}-${i.id}`} item={i} />
                ))}
              </ul>
            )}
            {list.hasNextPage && (
              <Button
                variant="outline"
                disabled={list.isFetchingNextPage}
                onClick={() => list.fetchNextPage()}
              >
                {t('results.more')}
              </Button>
            )}
          </section>
        </div>
      )}
    </Page>
  )
}
