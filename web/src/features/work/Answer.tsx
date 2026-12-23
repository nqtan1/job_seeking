import { Markdown } from '@/features/coach/Markdown'
import { Cite } from '@/components/type/Cite'
import type { Claim, Source } from './api'
import { safeLink } from '@/lib/links'
import { sourceName } from './lib'
import { useWorkText } from './messages'

const LINK =
  'text-left text-ink underline decoration-rule underline-offset-4 hover:decoration-vermilion focus-visible:outline-2 focus-visible:outline-vermilion'

/** An agent's answer (plain text), then what it found: each claim opens its first source (a
 *  library item in the reader at the quote, a web page at its address) and lists the others. A
 *  claim the code could not check against its sources says so. */
export function Answer({
  text,
  claims,
  sources,
  onCite,
  onHow,
}: {
  text: string
  claims: Claim[]
  sources: Map<string, Source>
  onCite: (s: Source) => void
  onHow?: () => void
}) {
  const t = useWorkText()
  return (
    <div className="space-y-2">
      <p className="t-caps text-soft">{t('work.agent')}</p>
      <div className="t-lead">
        <Markdown>{text}</Markdown>
      </div>
      {claims.length > 0 && (
        <ul aria-label={t('work.found')} className="t-body space-y-1 border-l-2 border-rule pl-3">
          {claims.map((c) => {
            const [first, ...others] = c.evidence_ids.flatMap((id) => sources.get(id) ?? [])
            const href = first?.kind === 'web' ? safeLink(first.url) : undefined
            return (
              <li key={c.id}>
                {!first ? (
                  c.text
                ) : href ? (
                  <a href={href} target="_blank" rel="noopener noreferrer" className={LINK}>
                    {c.text}
                  </a>
                ) : (
                  <button type="button" onClick={() => onCite(first)} className={LINK}>
                    {c.text}
                  </button>
                )}
                {others.map((s, i) => (
                  <Cite
                    key={s.id}
                    n={i + 2}
                    label={t('work.source_n', { n: i + 2, name: sourceName(s) })}
                    onOpen={() => onCite(s)}
                  />
                ))}
                {!c.verified && (
                  <span className="t-ui ml-2 text-vermilion">{t('work.unchecked')}</span>
                )}
              </li>
            )
          })}
        </ul>
      )}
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
