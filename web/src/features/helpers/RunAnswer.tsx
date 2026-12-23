import './lib' // registers the Studio messages
import { Check, Copy } from 'lucide-react'
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { cn } from 'cn'
import { Button } from '@/components/ui/button'
import { useI18n, useT } from '@/i18n'
import type { Run } from './api'
import { AnswerFields } from './AnswerFields'
import { answerFields, answerText, inWords, labelsOf } from './answer'
import type { Graph } from './graph'
import { seconds } from './lib'
import { durationMs, startedText } from './monitor'
import { Report } from './Report'
import { researchStep } from './report'
import { RunStatusBadge } from './ui'

function CopyAnswer({ text }: { text: string }) {
  const t = useT()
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

/** Status, when it started, how long it took, how many steps: a line, or a ruled column in the margin. */
function Facts({ run }: { run: Run }) {
  const { t, locale } = useI18n()
  const took = durationMs(run)
  const done = run.steps.filter((s) => s.status === 'done').length
  return (
    <ul className="t-ui m-0 flex list-none flex-wrap items-center gap-x-5 gap-y-1 p-0 text-soft tabular-nums @4xl:flex-col @4xl:items-stretch @4xl:gap-0 @4xl:divide-y @4xl:divide-rule @4xl:border-y @4xl:border-rule @4xl:*:py-2">
      <li>
        <RunStatusBadge status={run.status} />
      </li>
      <li>{startedText(run, t, locale)}</li>
      {took !== null && <li>{t('helpers.ui.took', { time: seconds(Math.max(took, 0)) })}</li>}
      <li>{t('helpers.ui.steps_done', { count: done })}</li>
    </ul>
  )
}

/** What the person (or the schedule) asked for, under the labels of the flow's Start step. */
function Asked({ run, graph }: { run: Run; graph: Graph | undefined }) {
  const t = useT()
  const labelOf = labelsOf(graph, 'input')
  const say = { yes: t('helpers.answer.yes'), no: t('helpers.answer.no') }
  const asked = answerFields(run.inputs)
  if (!asked.length) return null
  return (
    <dl aria-label={t('helpers.answer.asked')} className="m-0 space-y-2 border-b-2 border-ink pb-5">
      {asked.map(([k, v]) => (
        <div key={k}>
          <dt className="t-ui text-soft">{labelOf(k)}</dt>
          <dd className="t-lead m-0 line-clamp-3 break-words text-ink">{inWords(v, say)}</dd>
        </div>
      ))}
    </dl>
  )
}

const MIN_CONTENTS = 3 // fewer headings than this need no table of contents

type Heading = { id: string; title: string }

/** The headings of the printed answer, each given an address. Read from the page, so a report, an
 *  agent's Markdown and titled fields all count the same way. */
function useHeadings(text: string) {
  const body = useRef<HTMLDivElement>(null)
  const id = useId()
  const [headings, setHeadings] = useState<Heading[]>([])
  useEffect(() => {
    const all = (tags: string) => [...(body.current?.querySelectorAll(tags) ?? [])]
    const top = all('h3')
    const found = top.length < MIN_CONTENTS ? all('h3, h4') : top // some reports only use small ones
    setHeadings(
      found.map((h, i) => {
        h.id = `${id}-${i}`
        return { id: h.id, title: h.textContent ?? '' }
      }),
    )
  }, [text, id])
  return { body, headings }
}

function Contents({ headings }: { headings: Heading[] }) {
  const t = useT()
  if (headings.length < MIN_CONTENTS) return null
  return (
    <nav aria-label={t('helpers.answer.contents')} className="hidden space-y-2 @4xl:block">
      <p className="t-caps text-soft">{t('helpers.answer.contents')}</p>
      <ol className="t-ui m-0 list-none space-y-1 p-0">
        {headings.map((h) => (
          <li key={h.id}>
            <a
              href={`#${h.id}`}
              className="block py-1 text-ink underline-offset-4 hover:text-vermilion hover:underline focus-visible:outline-2 focus-visible:outline-vermilion"
            >
              {h.title}
            </a>
          </li>
        ))}
      </ol>
    </nav>
  )
}

/** What a finished run says: a research report, or the fields of its result. */
function useAnswer(run: Run, graph?: Graph) {
  const t = useT()
  const result = run.result ?? {}
  const research = researchStep(run)?.output
  const report = research && typeof result.report === 'string' ? result.report : null
  const fields = answerFields(result)
  const labelOf = labelsOf(graph, 'output')
  const say = { yes: t('helpers.answer.yes'), no: t('helpers.answer.no') }
  return {
    research,
    report,
    fields,
    labelOf,
    say,
    text: report ?? answerText(fields, labelOf, say),
  }
}

/** The answer alone, without its sheet (a block of Today). */
export function RunAnswerBody({ run, graph }: { run: Run; graph?: Graph }) {
  const t = useT()
  const { research, report, fields, labelOf, say } = useAnswer(run, graph)
  if (report !== null)
    return (
      <Report
        text={report}
        sources={research?.sources}
        suggestions={research?.search_suggestions_html}
      />
    )
  if (fields.length > 0) return <AnswerFields fields={fields} labelOf={labelOf} say={say} />
  // the steps end a moment before the run does: no verdict until it has ended
  if (!run.finished_at) return null
  return (
    <p role="status" className="t-note">
      {t('helpers.run.no_result')}
    </p>
  )
}

/** The answer of a finished run as a document: what was asked, then the answer on a sheet (a
 *  research report with its numbered sources, or the result's fields). Where there is room, the
 *  run's facts and the contents sit in the margin. A rejection is told by `Rejected`, a failure
 *  by the run header. */
export function RunAnswer({
  run,
  graph,
  name,
  facts = true,
  fill = false,
  children,
}: {
  run: Run
  graph?: Graph
  /** Titles the sheet where the page around it does not already say which flow this is. */
  name?: string
  facts?: boolean
  /** The sheet is as tall as the room it gets (`pane` windows) and its text scrolls inside it. */
  fill?: boolean
  /** Under the sheet (the rating). */
  children?: ReactNode
}) {
  const t = useT()
  const { text } = useAnswer(run, graph)
  const { body, headings } = useHeadings(text)
  if (run.status !== 'done' || run.result?.decision === 'rejected') return null
  return (
    <section
      aria-label={t('helpers.node.output')}
      className={cn('@container min-w-0', fill && 'pane:h-full')}
    >
      <div
        className={cn(
          'grid gap-4 @4xl:gap-8',
          facts && '@4xl:grid-cols-[minmax(0,1fr)_14rem]',
          fill && 'pane:h-full pane:grid-rows-[minmax(0,1fr)]',
        )}
      >
        {facts && (
          <aside
            className={cn(
              'flex flex-col gap-6 @4xl:order-last',
              fill
                ? 'pane:min-h-0 pane:overflow-y-auto'
                : '@4xl:sticky @4xl:top-20 @4xl:self-start',
            )}
          >
            <Facts run={run} />
            <Contents headings={headings} />
          </aside>
        )}
        <div className={cn('flex min-w-0 flex-col gap-4', fill && 'pane:min-h-0')}>
          <article
            className={cn(
              'flex flex-col border border-rule bg-sheet shadow-panel',
              fill && 'pane:min-h-0 pane:flex-1',
            )}
          >
            <header className="flex shrink-0 items-center justify-between gap-3 border-b border-rule px-4 py-2 @2xl:px-10">
              <h2 className="t-caps text-soft">{t('helpers.node.output')}</h2>
              {text && <CopyAnswer text={text} />}
            </header>
            <div
              tabIndex={fill ? 0 : undefined}
              className={cn(
                'relative px-4 py-5 @2xl:px-10 @2xl:py-7',
                fill &&
                  'outline-offset-[-2px] focus-visible:outline-2 focus-visible:outline-vermilion pane:min-h-0 pane:flex-1 pane:overflow-y-auto',
              )}
            >
              <div className="mx-auto max-w-[44rem] space-y-6">
                {name && <p className="t-display-m text-balance">{name}</p>}
                <Asked run={run} graph={graph} />
                <div ref={body} className="run-doc t-body space-y-4 break-words">
                  <RunAnswerBody run={run} graph={graph} />
                </div>
              </div>
            </div>
          </article>
          {children && <div className="shrink-0">{children}</div>}
        </div>
      </div>
    </section>
  )
}
