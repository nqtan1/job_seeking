import './lib' // registers the Studio messages
import { type ComponentProps, useId } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { SearchSuggestions } from '@/components/SearchSuggestions'
import { Rule } from '@/components/type/Rule'
import { useT } from '@/i18n'
import { safeLink } from '@/lib/links'
import { linkCitations, sourcesOf } from './report'

/** `https://www.example.com/a/b` → `example.com`. */
const domain = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

const LINK = 'text-vermilion underline underline-offset-2'

/** A link in a report. A citation jumps to its source; any other address is shown in full, so
 *  text taken from a web page can never hide where it leads. */
function ReportLink({ href, children }: ComponentProps<'a'>) {
  if (href?.startsWith('#source'))
    return (
      <a
        href={href}
        className="mx-0.5 align-super text-[0.7em] leading-none font-semibold text-vermilion underline-offset-2 hover:underline"
      >
        {children}
      </a>
    )
  if (!href || !/^https?:\/\//i.test(href)) return <span>{children}</span>
  return (
    <>
      {String(children) !== href && <>{children} </>}
      <a href={href} target="_blank" rel="noopener noreferrer" className={`${LINK} break-all`}>
        {href}
      </a>
    </>
  )
}

const components = {
  a: ReportLink,
  h1: (p: ComponentProps<'h3'>) => <h3>{p.children}</h3>,
  h2: (p: ComponentProps<'h3'>) => <h3>{p.children}</h3>,
  h3: (p: ComponentProps<'h4'>) => <h4>{p.children}</h4>,
  ul: (p: ComponentProps<'ul'>) => <ul className="list-disc space-y-1 pl-5">{p.children}</ul>,
  ol: (p: ComponentProps<'ol'>) => <ol className="list-decimal space-y-1 pl-5">{p.children}</ol>,
  table: (p: ComponentProps<'table'>) => (
    <div className="overflow-x-auto">
      <table>{p.children}</table>
    </div>
  ),
}

/** A research report with its numbered sources and, as Google requires, its search suggestions.
 *  Raw HTML is never rendered (react-markdown escapes it) and images are dropped. */
export function Report({
  text,
  sources,
  suggestions,
}: {
  text: string
  sources: unknown
  suggestions?: unknown
}) {
  const t = useT()
  const list = sourcesOf(sources)
  const id = `source${useId()}` // Today can show several reports
  return (
    <div className="run-doc min-w-0 space-y-4">
      <div className="t-body max-w-[44rem] space-y-3 break-words">
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          components={components}
          disallowedElements={['img']}
        >
          {linkCitations(text, list.length, id)}
        </ReactMarkdown>
      </div>
      {list.length > 0 && (
        <section aria-label={t('helpers.report.sources')} className="space-y-2 pt-4">
          <Rule />
          <h3>{t('helpers.report.sources')}</h3>
          <ol className="t-ui m-0 list-none divide-y divide-rule p-0">
            {list.map((s) => (
              <li key={s.n} id={`${id}-${s.n}`} className="flex gap-3 py-2.5 target:bg-muted">
                <span className="w-5 shrink-0 text-right text-soft tabular-nums">{s.n}</span>
                <span className="min-w-0 break-words">
                  {safeLink(s.url) ? (
                    <a
                      href={safeLink(s.url)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={LINK}
                    >
                      {s.title}
                    </a>
                  ) : (
                    s.title
                  )}
                  {s.url && <span className="block text-soft">{domain(s.url)}</span>}
                </span>
              </li>
            ))}
          </ol>
        </section>
      )}
      {typeof suggestions === 'string' && (
        <SearchSuggestions html={suggestions} title={t('helpers.events.suggestions')} tall />
      )}
    </div>
  )
}
