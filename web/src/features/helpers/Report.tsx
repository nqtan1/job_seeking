import './lib' // registers the Studio messages
import type { ComponentProps } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { SearchSuggestions } from '@/components/SearchSuggestions'
import { useT } from '@/i18n'
import { safeLink } from '@/lib/links'
import { linkCitations, sourcesOf } from './report'

const LINK = 'text-primary underline underline-offset-2'

/** A link in a report. A citation jumps to its source; any other address is shown in full, so
 *  text taken from a web page can never hide where it leads. */
function ReportLink({ href, children }: ComponentProps<'a'>) {
  if (href?.startsWith('#source-'))
    return (
      <a href={href} className={LINK}>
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
  h1: (p: ComponentProps<'h3'>) => <h3 className="text-base font-semibold">{p.children}</h3>,
  h2: (p: ComponentProps<'h3'>) => <h3 className="text-base font-semibold">{p.children}</h3>,
  h3: (p: ComponentProps<'h4'>) => <h4 className="font-semibold">{p.children}</h4>,
  ul: (p: ComponentProps<'ul'>) => <ul className="list-disc space-y-1 pl-5">{p.children}</ul>,
  ol: (p: ComponentProps<'ol'>) => <ol className="list-decimal space-y-1 pl-5">{p.children}</ol>,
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
  return (
    <div className="min-w-0 space-y-4">
      <div className="max-w-prose space-y-3 text-sm leading-relaxed break-words">
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          components={components}
          disallowedElements={['img']}
        >
          {linkCitations(text, list.length)}
        </ReactMarkdown>
      </div>
      {list.length > 0 && (
        <section aria-label={t('helpers.report.sources')} className="space-y-1.5">
          <h3 className="text-sm font-semibold">{t('helpers.report.sources')}</h3>
          <ol className="space-y-1 text-sm">
            {list.map((s) => (
              <li key={s.n} id={`source-${s.n}`} className="break-words target:bg-accent">
                <span className="text-muted-foreground">[{s.n}] </span>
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
                {s.url && (
                  <span className="block text-xs break-all text-muted-foreground">{s.url}</span>
                )}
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
