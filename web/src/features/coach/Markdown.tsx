import ReactMarkdown, { type Components, defaultUrlTransform } from 'react-markdown'
import remarkBreaks from 'remark-breaks'
import remarkGfm from 'remark-gfm'
import { useEffect, useMemo, useState } from 'react'
import { useT } from '@/i18n'
import type { Citation } from './api'
import { AddSteps, ChartBlock, OffersBlock } from './Blocks'
import { answerTree, parseChart, parseOffers, stepsOf, textOf } from './blocks'
import { CiteMarker } from './CiteMarker'
import { shownLink } from './links'
import type { Plugins } from './math'

// Raw HTML in a reply is never rendered (react-markdown escapes it) and `javascript:` URLs are
// dropped by its default URL transform. Links open in a new tab, without referrer.
const components: Components = {
  a: ({ href, children }) =>
    href ? (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="underline underline-offset-2"
      >
        {children}
      </a>
    ) : (
      children
    ),
  h1: ({ children }) => <h3 className="mt-3 text-base font-semibold">{children}</h3>,
  h2: ({ children }) => <h3 className="mt-3 text-base font-semibold">{children}</h3>,
  h3: ({ children }) => <h4 className="mt-3 text-sm font-semibold">{children}</h4>,
  h4: ({ children }) => <h4 className="mt-3 text-sm font-semibold">{children}</h4>,
  ol: ({ children }) => <ol className="my-2 list-decimal space-y-1 pl-5">{children}</ol>,
  p: ({ children }) => <p className="my-2 first:mt-0 last:mb-0">{children}</p>,
  hr: () => <hr className="my-3 border-border" />,
  code: ({ children }) => (
    <code className="rounded bg-background/60 px-1 text-[0.85em]">{children}</code>
  ),
  // in a narrow column each row is a card: the cell says its column's name itself
  table: ({ children }) => (
    <div className="@container my-3">
      <div className="overflow-x-auto">
        <table role="table" className="text-sm @max-md:block @max-md:w-full">
          {children}
        </table>
      </div>
    </div>
  ),
  thead: ({ children }) => <thead className="@max-md:sr-only">{children}</thead>,
  tbody: ({ children }) => (
    <tbody role="rowgroup" className="@max-md:block @max-md:space-y-2">
      {children}
    </tbody>
  ),
  tr: ({ children }) => (
    <tr role="row" className="@max-md:block @max-md:border @max-md:border-rule @max-md:py-1">
      {children}
    </tr>
  ),
  th: ({ children }) => (
    <th role="columnheader" className="border border-rule px-2 py-1 text-left">
      {children}
    </th>
  ),
  td: ({ children, node }) => (
    <td
      role="cell"
      data-label={node?.properties.dataLabel}
      className="border border-rule px-2 py-1 align-top @max-md:block @max-md:border-0 @max-md:before:mr-2 @max-md:before:text-soft @max-md:before:content-[attr(data-label)] @max-md:first:font-semibold"
    >
      {children}
    </td>
  ),
}

/** `[=]` and `[?]`: worked out by the assistant, or not checked. */
function Said({ unsure }: { unsure: boolean }) {
  const t = useT()
  return (
    <span
      title={t(unsure ? 'coach.mark.unsure_long' : 'coach.mark.worked_long')}
      className={`t-ui mx-1 border border-dashed px-1 align-middle text-[11px] whitespace-nowrap ${unsure ? 'border-vermilion text-vermilion' : 'border-soft text-soft'}`}
    >
      {t(unsure ? 'coach.mark.unsure' : 'coach.mark.worked')}
    </span>
  )
}

/** A fenced block: one the app draws, else the text as it was written. While the answer is being
 *  written (`live`) an unfinished chart says so instead of showing half its data. */
function Fence({ kind, body, live }: { kind: string; body: string; live?: boolean }) {
  const t = useT()
  const chart = kind === 'chart' ? parseChart(body) : null
  if (chart) return <ChartBlock chart={chart} />
  const offers = kind === 'offers' ? parseOffers(body) : null
  if (offers) return <OffersBlock offers={offers} />
  if (live && (kind === 'chart' || kind === 'offers'))
    return <p className="t-note my-3">{t('coach.block.drawing')}</p>
  return (
    <pre className="my-3 overflow-x-auto border border-rule bg-background/60 p-3 text-[0.85em]">
      <code>{body}</code>
    </pre>
  )
}

type Math = Plugins

/** Maths ($…$, $$…$$) is drawn by KaTeX, loaded only when a text has some: no cost on the first load. */
function useMath(text: string): Math | null {
  const [math, setMath] = useState<Math | null>(null)
  const needed = /\$[^$]+\$/.test(text)
  useEffect(() => {
    if (needed && !math) void import('./math').then((m) => setMath(m.math))
  }, [needed, math])
  return math
}

type Props = {
  children: string
  cites?: Citation[]
  onCite?: (i: number) => void
  live?: boolean
}

const NONE: Citation[] = []

export function Markdown({ children, cites = NONE, onCite, live }: Props) {
  const drawn: Components = useMemo(
    () => ({
      ...components,
      mark: ({ node, children: c }) => {
        const n = String(node?.properties.dataN)
        if (n === '=' || n === '?') return <Said unsure={n === '?'} />
        const cite = cites[Number(n) - 1]
        if (!cite || !onCite) return c
        return <CiteMarker c={cite} n={Number(n)} onOpen={() => onCite(Number(n) - 1)} />
      },
      pre: ({ node, children: c }) => {
        const code = node?.children[0]
        if (code?.type !== 'element') return <pre>{c}</pre>
        const names = code.properties.className
        const kind = Array.isArray(names) ? String(names[0]).replace('language-', '') : ''
        const body = textOf(code).trim()
        if (kind !== 'verdict') return <Fence kind={kind} body={body} live={live} />
        return (
          <div className="my-3 border-l-4 border-vermilion bg-sheet px-4 py-3 text-[1.05em] font-semibold">
            <Markdown cites={cites} onCite={onCite}>
              {body}
            </Markdown>
          </div>
        )
      },
      ul: ({ node, children: c }) => {
        const steps = String(node?.properties.className).includes('contains-task-list')
        if (!steps || !node) return <ul className="my-2 list-disc space-y-1 pl-5">{c}</ul>
        const todo = stepsOf(node)
        return (
          <>
            <ul className="my-2 list-none space-y-1.5 pl-0">{c}</ul>
            {!live && todo.length > 0 && <AddSteps steps={todo} />}
          </>
        )
      },
      input: ({ checked }) => (
        <span aria-hidden className="mr-2 inline-block">
          {checked ? '☑' : '☐'}
        </span>
      ),
    }),
    [cites, onCite, live],
  )
  const math = useMath(children)
  return (
    <ReactMarkdown
      remarkPlugins={math ? [remarkGfm, remarkBreaks, math.remark] : [remarkGfm, remarkBreaks]}
      rehypePlugins={math ? [answerTree, math.rehype] : [answerTree]}
      components={drawn}
      urlTransform={(url) => shownLink(defaultUrlTransform(url), children)}
      disallowedElements={['img']} // an image URL is a way to smuggle data out
    >
      {children}
    </ReactMarkdown>
  )
}
