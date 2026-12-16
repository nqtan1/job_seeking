import { Link } from 'react-router'
import { useI18n } from '@/i18n'
import { ErrorMessage } from '@/components/ErrorMessage'
import { REASONS, reasonFix, reasonText } from '@/lib/reasons'
import { cn } from 'cn'
import type { State } from './lib'
import { useToolsText } from './messages'

const TONE = {
  ready: 'text-ink',
  untried: 'text-soft',
  setup: 'text-vermilion',
  down: 'text-vermilion',
  approve: 'text-vermilion',
}

/** A state in one word, in its colour (the words carry the meaning, never the colour alone). */
export function StateText({ state }: { state: State }) {
  const t = useToolsText()
  return (
    <span className={cn('t-ui shrink-0 font-semibold', TONE[state.tone])}>
      {t(`tools.tone.${state.tone}`)}
    </span>
  )
}

/** The reason in words and, when a page fixes it, the link there. */
export function ReasonLine({
  state,
  where,
}: {
  state: State
  where?: { tool?: string; provider?: string }
}) {
  const { lang } = useI18n()
  const t = useToolsText()
  if (!state.reason) return null
  const fix = reasonFix(state.reason, where)
  return (
    <p className="t-ui text-soft">
      {reasonText(state.reason, lang)}{' '}
      {fix && (
        <Link
          to={fix}
          className="font-semibold text-vermilion underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-vermilion"
        >
          {t('tools.fix')}
        </Link>
      )}
    </p>
  )
}

/** An API error whose code is a reason code (an MCP server refused: unsafe_url, timeout, ...) in
 *  the person's language; any other error as usual. */
export function ReasonError({ error }: { error: unknown }) {
  const { lang } = useI18n()
  const code = (error as { code?: string } | null)?.code
  if (!code || !(code in REASONS)) return <ErrorMessage error={error} />
  return (
    <p role="alert" className="t-ui text-vermilion">
      {reasonText(code, lang)}
    </p>
  )
}
