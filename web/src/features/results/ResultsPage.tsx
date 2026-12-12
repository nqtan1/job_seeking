import { FolderOpen, Layers, Search, X } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { Link, Navigate } from 'react-router'
import { cn } from 'cn'
import { EmptyState } from '@/components/EmptyState'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Page } from '@/components/Page'
import { Modal } from '@/components/Modal'
import { ListSkeleton } from '@/components/Skeleton'
import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import { useMe } from '@/features/settings/api'
import { registerMessages, useI18n } from '@/i18n'
import { results } from '@/i18n/messages/results'
import { track } from '@/lib/analytics'
import { type Folder, type ResultItem, type Selection, useFolders, useResults } from './api'
import { Ago, KindIcon, KindPill, ResultPreview } from './ResultPreview'
import { subtitleOf } from './readable'

registerMessages(results) // with this lazy chunk, before the page renders

type Entry = { key: string; sel: Selection; label: string; count?: number; depth: number }
const keyOf = (i: ResultItem) => `${i.kind}-${i.id}`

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

/** The folders: a select on a phone, a tree from md up; the 30-day hint under both. */
function Folders(props: {
  tree: Entry[]
  current: string
  onPick: (key: string) => void
  label: string
}) {
  const { t } = useI18n()
  const { tree, current, onPick, label } = props
  return (
    <div className="min-w-0 space-y-2 md:rounded-2xl md:border md:bg-card md:p-2 md:shadow-panel">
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
        <ul className="space-y-0.5">
          {tree.map((e) => (
            <li key={e.key}>
              <button
                type="button"
                aria-current={e.key === current ? 'true' : undefined}
                onClick={() => onPick(e.key)}
                className={cn(
                  'flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-sm hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none',
                  e.depth && 'pl-7',
                  e.key === current && 'bg-accent font-semibold text-primary',
                )}
              >
                <span className="flex min-w-0 items-center gap-2">
                  {e.sel.kind === 'all' ? (
                    <Layers className="size-4 shrink-0" aria-hidden />
                  ) : (
                    <KindIcon kind={e.sel.kind} />
                  )}
                  <span className="truncate" title={e.label}>
                    {e.label}
                  </span>
                </span>
                {e.count !== undefined && (
                  <span className="text-xs text-muted-foreground">{e.count}</span>
                )}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <p className="px-2.5 pb-1 text-xs text-muted-foreground">{t('results.flow_runs.hint')}</p>
    </div>
  )
}

/** One result as a card: type pill, date, title, a short preview. */
function Card({ item, on, onPick }: { item: ResultItem; on: boolean; onPick: () => void }) {
  const { t, locale } = useI18n()
  const sub = subtitleOf(item, t)
  return (
    <li>
      <button
        type="button"
        aria-pressed={on}
        onClick={onPick}
        className={cn(
          'flex h-full w-full flex-col gap-2 rounded-xl border bg-card p-4 text-left shadow-panel hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none',
          on && 'ring-2 ring-primary/40',
        )}
      >
        <span className="flex items-center justify-between gap-2">
          <KindPill kind={item.kind} />
          <Ago iso={item.created_at} locale={locale} />
        </span>
        <span className="line-clamp-2 leading-snug font-semibold">{item.title || '—'}</span>
        {sub && <span className="line-clamp-3 text-sm text-muted-foreground">{sub}</span>}
      </button>
    </li>
  )
}

/** The cards of the current folder, newest or oldest first (the loaded pages), and Show more. */
function Cards(props: {
  heading: string
  sort: ReactNode
  list: ReturnType<typeof useResults>
  shown: ResultItem[]
  current?: ResultItem
  onPick: (i: ResultItem) => void
}) {
  const { t } = useI18n()
  const { heading, list, shown, current, onPick } = props
  return (
    <section aria-labelledby="cards-h" className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="cards-h" className="text-base font-semibold">
          {heading} <span className="font-normal text-muted-foreground">· {shown.length}</span>
        </h2>
        {props.sort}
      </div>
      {list.isPending ? (
        <ListSkeleton />
      ) : list.error ? (
        <ErrorMessage error={list.error} />
      ) : shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('results.no_match')}</p>
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(18rem,100%),1fr))] gap-3">
          {shown.map((i) => (
            <Card key={keyOf(i)} item={i} on={i === current} onPick={() => onPick(i)} />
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
  )
}

/** The folder lives in the URL (?folder=) so back and refresh keep it; replaceState, not a
 *  router navigation: nothing to re-render or abort (AGENTS §8). */
function useFolderKey() {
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
  return [key, pick] as const
}

/** The search once typing pauses (one request, not one per key). */
function useDebounced(value: string) {
  const [v, setV] = useState('')
  useEffect(() => {
    const id = setTimeout(() => setV(value.trim()), 300)
    return () => clearTimeout(id)
  }, [value])
  return v
}

/** The search box in the header (searched on the server, see `useDebounced`). */
function SearchBox({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { t } = useI18n()
  return (
    <div className="relative w-full sm:w-80">
      <Search
        className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden
      />
      <Input
        className="pl-8"
        type="search"
        aria-label={t('results.search')}
        placeholder={t('results.search')}
        maxLength={100}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  )
}

/** The preview: the third column from xl, else a side panel over the page while `dialog`. */
function Preview({
  item,
  dialog,
  onClose,
}: {
  item: ResultItem | undefined
  dialog: boolean
  onClose: () => void
}) {
  const { t } = useI18n()
  return (
    <>
      {!dialog && (
        <div className="hidden min-w-0 xl:sticky xl:top-6 xl:block">
          {item ? (
            <ResultPreview item={item} />
          ) : (
            <p className="text-sm text-muted-foreground">{t('results.pick')}</p>
          )}
        </div>
      )}
      <Modal
        side
        open={dialog && !!item}
        label={item?.title || t('results.title')}
        onClose={onClose}
      >
        <div className="space-y-3 p-4">
          <Button
            variant="ghost"
            size="icon"
            className="ml-auto flex"
            aria-label={t('results.close')}
            onClick={onClose}
          >
            <X />
          </Button>
          {item && <ResultPreview item={item} />}
        </div>
      </Modal>
    </>
  )
}

export function ResultsPage() {
  const { t } = useI18n()
  const me = useMe()
  const folders = useFolders()
  useEffect(() => track('results_opened'), [])
  const [key, pickFolder] = useFolderKey()
  const [query, setQuery] = useState('')
  const q = useDebounced(query)
  const [sort, setSort] = useState<'new' | 'old'>('new')
  const [sel, setSel] = useState<string>()
  // From xl the preview is a third column; below, a card opens it in a side panel.
  const [dialog, setDialog] = useState(false)
  const tree = entries(folders.data ?? [], t)
  const current = tree.find((e) => e.key === key) ?? tree[0]
  const list = useResults(current.sel, q)

  if (me.data && !me.data.results_enabled) return <Navigate to="/" replace />
  const total = (folders.data ?? []).reduce((n, f) => n + f.count, 0)
  const loaded = (list.data?.pages ?? []).flat()
  const shown = sort === 'new' ? loaded : [...loaded].reverse()
  const picked = shown.find((i) => keyOf(i) === sel) ?? shown[0]
  const pick = (i: ResultItem) => {
    setSel(keyOf(i))
    if (!(window.matchMedia?.('(min-width: 80rem)').matches ?? true)) setDialog(true)
  }

  return (
    <Page
      title={t('results.title')}
      description={t('results.lead')}
      actions={total > 0 && <SearchBox value={query} onChange={setQuery} />}
    >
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
        // Folders | cards | preview from xl; below, the preview opens over the page (no copy of a card).
        <div className="grid items-start gap-5 md:grid-cols-[14rem_minmax(0,1fr)] xl:grid-cols-[14rem_minmax(0,1fr)_24rem]">
          <Folders
            tree={tree}
            current={current.key}
            onPick={(k) => {
              pickFolder(k)
              setSel(undefined)
            }}
            label={t('results.folders')}
          />
          <Cards
            heading={current.label}
            sort={
              <NativeSelect
                size="sm"
                aria-label={t('results.sort')}
                value={sort}
                onChange={(e) => setSort(e.target.value as 'new' | 'old')}
              >
                <option value="new">{t('results.sort.new')}</option>
                <option value="old">{t('results.sort.old')}</option>
              </NativeSelect>
            }
            list={list}
            shown={shown}
            current={picked}
            onPick={pick}
          />
          <Preview item={picked} dialog={dialog} onClose={() => setDialog(false)} />
        </div>
      )}
    </Page>
  )
}
