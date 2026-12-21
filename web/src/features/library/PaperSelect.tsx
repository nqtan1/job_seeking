import { useState } from 'react'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useLibraryText } from './messages'
import { type Paper, useStartResearch } from './research'

/** The tick box before a row's title. */
export function PaperCheck({
  paper,
  on,
  onChange,
}: {
  paper: Paper
  on: boolean
  onChange: () => void
}) {
  const t = useLibraryText()
  return (
    <input
      type="checkbox"
      checked={on}
      onChange={onChange}
      aria-label={t('library.pick_paper', { title: paper.title || t('library.untitled') })}
      className="size-4 accent-vermilion"
    />
  )
}

/** Sticky bar once something is ticked: one question box and "Research with N papers". */
export function ResearchBar({ picked, onClear }: { picked: Paper[]; onClear: () => void }) {
  const t = useLibraryText()
  const { start, pending, error } = useStartResearch()
  const [q, setQ] = useState('')
  if (!picked.length) return null
  return (
    <form
      aria-label={t('library.research_bar')}
      onSubmit={(e) => {
        e.preventDefault()
        start(picked, q)
      }}
      className="sticky bottom-16 z-10 space-y-2 border-t-2 border-ink bg-paper p-3 lg:bottom-0"
    >
      <Input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        aria-label={t('library.research_q')}
        placeholder={t('library.research_q')}
      />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" loading={pending}>
          {picked.length === 1
            ? t('library.research_1')
            : t('library.research_n', { n: picked.length })}
        </Button>
        <Button type="button" variant="ghost" onClick={onClear}>
          {t('library.clear')}
        </Button>
      </div>
      <ErrorMessage error={error} />
    </form>
  )
}

/** In the preview: research with this one paper (a small question box is not needed: the default asks for a summary). */
export function ResearchThis({ paper }: { paper: Paper }) {
  const t = useLibraryText()
  const { start, pending, error } = useStartResearch()
  return (
    <div className="space-y-2">
      <Button variant="outline" size="sm" loading={pending} onClick={() => start([paper], '')}>
        {t('library.research_1')}
      </Button>
      <ErrorMessage error={error} />
    </div>
  )
}
