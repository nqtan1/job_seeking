import { MessageCircle, Trash2 } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { Kicker } from '@/components/type/Kicker'
import { Rule } from '@/components/type/Rule'
import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { FileDrop } from '@/components/FileDrop'
import { askLibraryUrl } from '@/features/coach/link'
import { useMe } from '@/lib/me'
import { describeError } from '@/lib/problem'
import { toast } from '@/lib/toast'
import {
  useCollections,
  useCreateCollection,
  useDeleteCollection,
  useForAgents,
  useSetIndexNew,
  useTidy,
  useTidyAnswer,
  useUploadPaper,
} from './api'
import { useLibraryText } from './messages'

type Line = { name: string; state: 'waiting' | 'uploading' | 'done' | 'failed'; reason?: string }

/** Under the drop zone: whether new papers are indexed by themselves. */
function IndexNew() {
  const t = useLibraryText()
  const me = useMe()
  const save = useSetIndexNew()
  if (!me.data) return null
  return (
    <>
      <label className="t-ui flex min-h-9 items-center gap-2">
        <input
          type="checkbox"
          checked={save.isPending ? save.variables : me.data.index_new_papers}
          disabled={save.isPending}
          onChange={(e) => save.mutate(e.target.checked)}
          className="size-4 accent-vermilion"
        />
        {t('library.agents.new')}
      </label>
      <ErrorMessage error={save.error} />
    </>
  )
}

export function UploadPaper() {
  const t = useLibraryText()
  const up = useUploadPaper()
  const [lines, setLines] = useState<Line[]>([])
  const [busy, setBusy] = useState(false)
  const [round, setRound] = useState(0)
  const set = (i: number, l: Partial<Line>) =>
    setLines((all) => all.map((x, j) => (j === i ? { ...x, ...l } : x)))
  // One POST per file, one after another: a failure is shown on its own line and the rest go on.
  const run = async (files: File[]) => {
    setBusy(true)
    setLines(files.map((f) => ({ name: f.name, state: 'waiting' })))
    let ok = 0
    for (const [i, f] of files.entries()) {
      set(i, { state: 'uploading' })
      try {
        await up.mutateAsync(f)
        ok += 1
        set(i, { state: 'done' })
      } catch (e) {
        set(i, { state: 'failed', reason: describeError(e) })
      }
    }
    setBusy(false)
    setRound((n) => n + 1) // a new drop zone forgets the old pick
    if (ok === files.length)
      toast(t(ok === 1 ? 'library.uploaded' : 'library.uploaded_n', { n: ok }))
    else toast(t('library.upload_summary', { ok, failed: files.length - ok }))
  }
  return (
    <div className="space-y-2">
      <FileDrop
        key={round}
        id="library-upload"
        label={t('library.upload')}
        prompt={t('library.upload_prompt')}
        hint={t('library.upload_hint')}
        accept="application/pdf,.pdf"
        multiple
        disabled={busy}
        onFiles={run}
      />
      <IndexNew />
      {lines.length > 0 && (
        <ul aria-label={t('library.upload_status')} className="t-ui space-y-1">
          {lines.map((l, i) => (
            <li key={i} className="flex flex-wrap items-baseline gap-x-2">
              <span className="min-w-0 flex-1 truncate" title={l.name}>
                {l.name}
              </span>
              <span
                className={l.state === 'failed' ? 'text-destructive' : 'text-soft'}
                role={l.state === 'failed' ? 'alert' : undefined}
              >
                {t(`library.upload_${l.state}`)}
              </span>
              {l.reason && <span className="basis-full text-destructive">{l.reason}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function Collections() {
  const t = useLibraryText()
  const cols = useCollections()
  const create = useCreateCollection()
  const del = useDeleteCollection()
  const agents = useForAgents()
  const [name, setName] = useState('')
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (name.trim()) create.mutate(name.trim(), { onSuccess: () => setName('') })
  }
  return (
    <section aria-labelledby="library-collections" className="space-y-2">
      <Kicker className="">
        <span id="library-collections">{t('library.collections')}</span>
      </Kicker>
      <Rule kind="ink" />
      {cols.error ? (
        <ErrorMessage error={cols.error} />
      ) : !cols.data ? (
        <ListSkeleton rows={2} />
      ) : cols.data.length === 0 ? (
        <p className="t-note">{t('library.collections_empty')}</p>
      ) : (
        <ul className="t-ui divide-y divide-rule">
          {cols.data.map((c) => (
            <li key={c.id} className="flex min-h-9 items-center justify-between gap-2">
              <span className="min-w-0 flex-1 truncate">
                {c.name} <span className="text-soft">({c.count})</span>
              </span>
              {c.papers > 0 && (
                <label className="flex min-h-9 shrink-0 items-center gap-2 text-soft">
                  <input
                    type="checkbox"
                    checked={c.for_agents === c.papers}
                    ref={(box) => {
                      if (box) box.indeterminate = c.for_agents > 0 && c.for_agents < c.papers
                    }}
                    disabled={agents.isPending}
                    onChange={(e) => agents.mutate({ collection_id: c.id, on: e.target.checked })}
                    aria-label={t('library.agents.folder', {
                      name: c.name,
                      n: c.for_agents,
                      all: c.papers,
                    })}
                    className="size-4 accent-vermilion"
                  />
                  <span aria-hidden>
                    {t('library.agents.count', { n: c.for_agents, all: c.papers })}
                  </span>
                </label>
              )}
              {c.for_agents > 0 && (
                <Link
                  to={askLibraryUrl([c.id])}
                  aria-label={t('library.ask_folder', { name: c.name })}
                  title={t('library.ask_folder', { name: c.name })}
                  className={buttonVariants({ variant: 'ghost', size: 'icon-sm' })}
                >
                  <MessageCircle />
                </Link>
              )}
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t('library.collection_delete', { name: c.name })}
                disabled={del.isPending}
                onClick={() => del.mutate(c.id)}
              >
                <Trash2 aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={submit} className="flex gap-2">
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-label={t('library.collection_new')}
          placeholder={t('library.collection_new')}
          maxLength={80}
        />
        <Button type="submit" variant="outline" disabled={create.isPending || !name.trim()}>
          {t('library.collection_add')}
        </Button>
      </form>
      <ErrorMessage error={create.error ?? del.error ?? agents.error} />
    </section>
  )
}

export function TidySuggestions() {
  const t = useLibraryText()
  const tidy = useTidy()
  const merge = useTidyAnswer('accept')
  const dismiss = useTidyAnswer('dismiss')
  const busy = merge.isPending || dismiss.isPending
  return (
    <section aria-labelledby="library-tidy" className="space-y-2">
      <Kicker>
        <span id="library-tidy">{t('library.tidy')}</span>
      </Kicker>
      <Rule kind="ink" />
      {tidy.error ? (
        <ErrorMessage error={tidy.error} />
      ) : !tidy.data ? (
        <ListSkeleton rows={1} />
      ) : tidy.data.length === 0 ? (
        <p className="t-note">{t('library.tidy_empty')}</p>
      ) : (
        <ul className="space-y-3">
          {tidy.data.map((s) => (
            <li key={s.id} className="t-ui space-y-1">
              <p className="t-caps text-soft">
                {t(s.reason === 'same_doi' ? 'library.tidy_same_doi' : 'library.tidy_same_title')}
              </p>
              <p>
                {s.first.title || t('library.untitled')} + {s.second.title || t('library.untitled')}
              </p>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    merge.mutate(s.id, { onSuccess: () => toast(t('library.merged')) })
                  }
                >
                  {t('library.merge')}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => dismiss.mutate(s.id)}
                >
                  {t('library.dismiss')}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <ErrorMessage error={merge.error ?? dismiss.error} />
    </section>
  )
}
