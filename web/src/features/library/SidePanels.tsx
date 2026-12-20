import { Trash2 } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { Kicker } from '@/components/type/Kicker'
import { Rule } from '@/components/type/Rule'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { FileDrop } from '@/components/FileDrop'
import { toast } from '@/lib/toast'
import {
  useCollections,
  useCreateCollection,
  useDeleteCollection,
  useTidy,
  useTidyAnswer,
  useUploadPaper,
} from './api'
import { useLibraryText } from './messages'

export function UploadPaper() {
  const t = useLibraryText()
  const up = useUploadPaper()
  const [round, setRound] = useState(0) // a new drop zone after each upload forgets the old file name
  return (
    <div className="space-y-2">
      <FileDrop
        key={round}
        id="library-upload"
        label={t('library.upload')}
        prompt={t('library.upload_prompt')}
        hint={t('library.upload_hint')}
        accept="application/pdf,.pdf"
        disabled={up.isPending}
        onFiles={([f]) =>
          up.mutate(f, {
            onSuccess: () => {
              toast(t('library.uploaded'))
              setRound((n) => n + 1)
            },
          })
        }
      />
      <ErrorMessage error={up.error} />
    </div>
  )
}

export function Collections() {
  const t = useLibraryText()
  const cols = useCollections()
  const create = useCreateCollection()
  const del = useDeleteCollection()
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
              <span className="truncate">
                {c.name} <span className="text-soft">({c.count})</span>
              </span>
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
      <ErrorMessage error={create.error ?? del.error} />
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
