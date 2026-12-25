import { ChevronRight } from 'lucide-react'
import { Link } from 'react-router'
import { StatusBadge } from '@/components/StatusBadge'
import { useI18n, useT } from '@/i18n'
import '@/i18n/messages/tracker'
import { SUMMARY } from '@/lib/ui'
import { appLink, groupBy, type Fact, type Page, type Period } from './lib'
import { useDiaryText } from './messages'

export const LINK =
  'text-vermilion underline break-words outline-offset-2 focus-visible:outline-2 focus-visible:outline-vermilion'

/** Done things, counted by kind. */
export function Counts({ counts }: { counts: Page['counts'] }) {
  const t = useDiaryText()
  const list = Object.entries(counts).filter(([, n]) => n > 0)
  if (list.length === 0) return <p className="t-note">{t('diary.nothing')}</p>
  return (
    <ul className="flex flex-wrap gap-1.5">
      {list.map(([kind, n]) => (
        <li key={kind}>
          <StatusBadge tone="outline">
            {t(`diary.kind.${kind as Fact['kind']}`)} · {n}
          </StatusBadge>
        </li>
      ))}
    </ul>
  )
}

/** Every fact of the period, by day, folded away. */
export function Everything({
  period,
  facts,
  leftOut,
}: {
  period: Period
  facts: Fact[]
  leftOut: number
}) {
  const t = useDiaryText()
  const { locale } = useI18n()
  if (facts.length === 0) return null
  const day = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long' })
  return (
    <details className="group">
      <summary className={SUMMARY}>
        <ChevronRight
          className="size-4 shrink-0 transition-transform group-open:rotate-90"
          aria-hidden
        />
        {t(`diary.everything.${period}`)}
      </summary>
      <div className="space-y-3 pt-2">
        {groupBy(facts, (f) => day.format(new Date(f.at))).map(([name, list]) => (
          <section key={name}>
            <h4 className="t-caps text-soft first-letter:uppercase">{name}</h4>
            <ul>
              {list.map((f) => (
                <Row key={f.ref} fact={f} />
              ))}
            </ul>
          </section>
        ))}
        {leftOut > 0 && <p className="t-note">{t('diary.left_out', { n: leftOut })}</p>}
      </div>
    </details>
  )
}

function Row({ fact }: { fact: Fact }) {
  const t = useDiaryText()
  const words = useT()
  const link = appLink(fact.link)
  const status =
    fact.kind === 'application' && fact.detail
      ? words(`tracker.status.${fact.detail}` as 'tracker.status.applied')
      : fact.detail
  const note = [
    t(`diary.kind.${fact.kind}`),
    status,
    fact.state === 'open' ? t('diary.still_open') : null,
  ]
  return (
    <li className="border-b border-rule py-1.5 last:border-b-0">
      {link ? (
        <Link to={link} className={LINK}>
          {fact.title}
        </Link>
      ) : (
        <span className="break-words">{fact.title}</span>
      )}
      <span className="t-ui block text-soft">{note.filter(Boolean).join(' · ')}</span>
    </li>
  )
}
