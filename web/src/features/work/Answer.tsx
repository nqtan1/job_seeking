import { Cite } from '@/components/type/Cite'
import type { Source } from './api'
import { citedLines, sourceName } from './lib'
import { useWorkText } from './messages'

/** An agent's answer, line by line; each line's citations open their source in the reader. A
 *  mark with no kept quote behind it says it was not checked. */
export function Answer({
  text,
  sources,
  onCite,
  onHow,
}: {
  text: string
  sources: Source[]
  onCite: (s: Source) => void
  onHow?: () => void
}) {
  const t = useWorkText()
  return (
    <div className="space-y-2">
      <p className="t-caps text-soft">{t('work.agent')}</p>
      {citedLines(text, sources).map((line, i) => (
        <p key={i} className="t-lead">
          {line.text}
          {line.cites.map(({ n, source }) =>
            source ? (
              <Cite
                key={n}
                n={n}
                label={t('work.source_n', { n, name: sourceName(source) })}
                onOpen={() => onCite(source)}
              />
            ) : (
              <span key={n}>
                <Cite n={n} label={t('work.unchecked')} />
                <span className="t-ui text-vermilion">{t('work.unchecked_short')}</span>
              </span>
            ),
          )}
        </p>
      ))}
      {onHow && (
        <button
          type="button"
          onClick={onHow}
          className="t-ui font-semibold text-soft underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-vermilion"
        >
          {t('work.how')}
        </button>
      )}
    </div>
  )
}
