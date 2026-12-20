import './lib' // registers the Studio messages
import { Check, Copy } from 'lucide-react'
import { useState } from 'react'
import { Kicker } from '@/components/type/Kicker'
import { Rule } from '@/components/type/Rule'
import { Button } from '@/components/ui/button'
import { Markdown } from '@/features/coach/Markdown'
import { useI18n } from '@/i18n'
import type { Run } from './api'
import { seconds } from './lib'
import { durationMs } from './monitor'
import { Report } from './Report'
import { researchStep } from './report'

const HIDDEN = new Set(['branch', 'decision', 'note', 'search_suggestions_html'])

/** `job_title` → "Job title": a field name read as a label. */
const label = (k: string) => (k.charAt(0).toUpperCase() + k.slice(1)).replaceAll('_', ' ')

/** The written fields of a result, empty ones and bookkeeping left out. */
function sections(result: Record<string, unknown>): [string, string][] {
  return Object.entries(result).flatMap(([k, v]): [string, string][] => {
    if (k.startsWith('_') || HIDDEN.has(k) || v == null) return []
    const text = Array.isArray(v)
      ? v.map((x) => `- ${typeof x === 'string' ? x : JSON.stringify(x)}`).join('\n')
      : typeof v === 'object'
        ? Object.entries(v)
            .map(([a, b]) => `- **${label(a)}**: ${String(b)}`)
            .join('\n')
        : String(v)
    return text.trim() ? [[k, text]] : []
  })
}

function CopyAnswer({ text }: { text: string }) {
  const { t } = useI18n()
  const [done, setDone] = useState(false)
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={() =>
        void navigator.clipboard?.writeText(text).then(() => {
          setDone(true)
          window.setTimeout(() => setDone(false), 1500)
        })
      }
    >
      {done ? <Check data-icon="inline-start" /> : <Copy data-icon="inline-start" />}
      {done ? t('helpers.copied') : t('helpers.copy')}
    </Button>
  )
}

/** Status, when it started, how long it took and how many steps, as one ruled row. */
function Facts({ run }: { run: Run }) {
  const { t, locale } = useI18n()
  const took = durationMs(run)
  const done = run.steps.filter((s) => s.status === 'done').length
  const facts = [
    t(`helpers.run.status.${run.status}`),
    t('helpers.monitor.started', {
      time: new Date(run.started_at ?? run.created_at).toLocaleTimeString(locale),
    }),
    took !== null && t('helpers.ui.took', { time: seconds(Math.max(took, 0)) }),
    t('helpers.ui.steps_done', { count: done }),
  ].filter((f): f is string => !!f)
  return (
    <ul className="t-ui m-0 flex list-none flex-wrap gap-x-5 gap-y-1 border-y border-rule p-0 py-2 text-soft tabular-nums">
      {facts.map((f) => (
        <li key={f}>{f}</li>
      ))}
    </ul>
  )
}

/** The answer of a finished run, the way the Daybook prints one: kicker and title, one ruled row of
 *  facts, the result as prose (a research report with its numbered sources), a Copy button. A
 *  rejection is told by `RunOutcome`; a failure by the run header. */
export function RunAnswer({
  run,
  name,
  facts = true,
}: {
  run: Run
  name?: string
  facts?: boolean
}) {
  const { t } = useI18n()
  if (run.status !== 'done' || run.result?.decision === 'rejected') return null
  const result = run.result ?? {}
  const research = researchStep(run)?.output
  const isReport = !!research && typeof result.report === 'string'
  const parts = sections(result)
  const text = isReport ? String(result.report) : parts.map(([, v]) => v).join('\n\n')
  return (
    <section aria-label={t('helpers.node.output')} className="min-w-0 space-y-3">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <Kicker>{t('helpers.node.output')}</Kicker>
          <h2 className="t-display-m">{name ?? t('helpers.run')}</h2>
        </div>
        {text && <CopyAnswer text={text} />}
      </header>
      <Rule kind="ink" />
      {facts && <Facts run={run} />}
      {isReport ? (
        <Report
          text={String(result.report)}
          sources={research.sources}
          suggestions={research.search_suggestions_html}
        />
      ) : parts.length === 0 ? (
        <p role="status" className="t-note">
          {t('helpers.run.no_result')}
        </p>
      ) : (
        <div className="t-body max-w-prose space-y-4 pt-1 break-words">
          {parts.map(([k, v]) => (
            <div key={k}>
              {parts.length > 1 && <p className="t-caps mb-1 text-soft">{label(k)}</p>}
              <Markdown>{v}</Markdown>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
