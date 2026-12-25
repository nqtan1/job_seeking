import { Splitter } from '@/components/Splitter'
import { SCROLL, Workspace } from '@/components/Workspace'
import { cn } from 'cn'
import { MessageCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Kicker } from '@/components/type/Kicker'
import { Rule } from '@/components/type/Rule'
import { askLibraryUrl } from '@/features/coach/link'
import { useSearchState } from '@/lib/useSearchState'
import { IndexSummary } from './IndexStatus'
import { IndexTable } from './IndexTable'
import { ResearchBar } from './PaperSelect'
import { Preview } from './Preview'
import type { Paper } from './research'
import { Collections, TidySuggestions, UploadPaper } from './SidePanels'
import { GROUPS, KINDS } from './lib'
import { useLibraryText } from './messages'

const KEYS = ['group', 'kind', 'state', 'q', 'doc', 'page'] as const

/** `/library`: the index on the left (filters kept in the URL), the chosen item on the right.
 *  `?doc=<id>&page=<n>` opens that item (at that page) straight away. */
export function LibraryPage() {
  const t = useLibraryText()
  const [s, set] = useSearchState(KEYS)
  const [text, setText] = useState(s.q)
  const [picked, setPicked] = useState<Paper[]>([])
  useEffect(() => {
    const id = setTimeout(() => text !== s.q && set({ q: text }), 250) // one request per pause, not per key
    return () => clearTimeout(id)
  }, [text, s.q, set])
  return (
    <Workspace className="gap-6">
      <header className="flex shrink-0 flex-wrap items-end gap-3">
        <div className="min-w-0 flex-[1_1_20rem]">
          <Kicker>{t('library.title')}</Kicker>
          <h1 className="t-display-m">{t('library.title')}</h1>
          <p className="t-note">{t('library.lead')}</p>
        </div>
        <Link to={askLibraryUrl()} className={buttonVariants()}>
          <MessageCircle /> {t('library.ask')}
        </Link>
      </header>
      <Rule kind="double" className="shrink-0" />
      <Splitter
        name="library"
        label={t('library.resize')}
        first={46}
        left={
          <div className={cn(SCROLL, 'space-y-4 lg:pr-2')}>
            <IndexSummary
              state={s.state}
              onState={(state) => set(state ? { state, kind: '' } : { state })}
            />
            <search aria-label={t('library.filters')} className="flex flex-wrap gap-2">
              <Input
                type="search"
                value={text}
                onChange={(e) => setText(e.target.value)}
                aria-label={t('library.search')}
                placeholder={t('library.search')}
                className="min-w-40 flex-1"
              />
              <NativeSelect
                value={s.group}
                onChange={(e) => set({ group: e.target.value })}
                aria-label={t('library.group')}
              >
                <NativeSelectOption value="">{t('library.any_group')}</NativeSelectOption>
                {GROUPS.map((g) => (
                  <NativeSelectOption key={g} value={g}>
                    {t(`library.group.${g}`)}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <NativeSelect
                value={s.kind}
                onChange={(e) => set({ kind: e.target.value })}
                aria-label={t('library.kind')}
              >
                <NativeSelectOption value="">{t('library.any_kind')}</NativeSelectOption>
                {KINDS.map((k) => (
                  <NativeSelectOption key={k} value={k}>
                    {t(`library.kind.${k}`)}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </search>
            <IndexTable
              filters={s}
              doc={s.doc}
              onOpen={(id) => set({ doc: id, page: '' })}
              onDeleted={(id) => {
                if (id === s.doc) set({ doc: '', page: '' })
                setPicked((all) => all.filter((x) => x.id !== id))
              }}
              picked={picked}
              onPick={(p) =>
                setPicked((all) =>
                  all.some((x) => x.id === p.id) ? all.filter((x) => x.id !== p.id) : [...all, p],
                )
              }
            />
            <UploadPaper />
            <ResearchBar picked={picked} onClear={() => setPicked([])} />
          </div>
        }
        right={
          <div className={cn(SCROLL, 'space-y-8 lg:pr-2')}>
            {s.doc ? (
              <Preview key={s.doc} docId={s.doc} page={Number(s.page) || 0} />
            ) : (
              <p className="t-note">{t('library.pick')}</p>
            )}
            <Collections />
            <TidySuggestions />
          </div>
        }
      />
    </Workspace>
  )
}
