import ReactMarkdown, { type Components } from 'react-markdown'
import remarkBreaks from 'remark-breaks'
import remarkGfm from 'remark-gfm'
import { Children, type ReactNode, useEffect, useState } from 'react'
import { useContextMenu } from '@/components/contextMenu'
import type { Citation } from './api'
import { CiteMenu, type CiteTarget } from './CiteMenu'
import { sameCite } from './lib'
import type { Plugins } from './math'

// Raw HTML in a reply is never rendered (react-markdown escapes it) and `javascript:` URLs are
// dropped by its default URL transform. Links open in a new tab, without referrer.
const components: Components = {
  a: ({ href, children }) => (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="underline underline-offset-2"
    >
      {children}
    </a>
  ),
  h1: ({ children }) => <h3 className="mt-3 text-base font-semibold">{children}</h3>,
  h2: ({ children }) => <h3 className="mt-3 text-base font-semibold">{children}</h3>,
  h3: ({ children }) => <h4 className="mt-3 text-sm font-semibold">{children}</h4>,
  h4: ({ children }) => <h4 className="mt-3 text-sm font-semibold">{children}</h4>,
  ul: ({ children }) => <ul className="my-2 list-disc space-y-1 pl-5">{children}</ul>,
  ol: ({ children }) => <ol className="my-2 list-decimal space-y-1 pl-5">{children}</ol>,
  p: ({ children }) => <p className="my-2 first:mt-0 last:mb-0">{children}</p>,
  hr: () => <hr className="my-3 border-border" />,
  code: ({ children }) => (
    <code className="rounded bg-background/60 px-1 text-[0.85em]">{children}</code>
  ),
  table: ({ children }) => (
    <div className="my-2 overflow-x-auto">
      <table className="text-xs">{children}</table>
    </div>
  ),
  th: ({ children }) => <th className="border px-2 py-1 text-left">{children}</th>,
  td: ({ children }) => <td className="border px-2 py-1">{children}</td>,
}

/** One "[2]" marker: opens its source in the pane; right click for the page and the link. */
function CiteMarker({ c, n, onCite }: { c: Citation; n: number; onCite: (i: number) => void }) {
  const menu = useContextMenu<CiteTarget>(sameCite)
  const target = { c, open: () => onCite(n - 1) }
  return (
    <>
      <button
        type="button"
        aria-label={c.title}
        onClick={target.open}
        {...menu.rowProps(target)}
        className="mx-0.5 rounded px-0.5 align-super text-[0.7em] font-semibold text-vermilion underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-vermilion"
      >
        [{n}]
      </button>
      <CiteMenu menu={menu} />
    </>
  )
}

/** Turns a marker like "[2]" in a text into a button that opens source 2 in the pane. */
function withCites(node: ReactNode, cites: Citation[], onCite: (i: number) => void): ReactNode {
  return Children.map(node, (child) =>
    typeof child !== 'string'
      ? child
      : child.split(/(\[\d{1,2}\])/).map((part, k) => {
          const i = /^\[(\d{1,2})\]$/.exec(part)?.[1]
          const c = i ? cites[Number(i) - 1] : undefined
          return c ? <CiteMarker key={k} c={c} n={Number(i)} onCite={onCite} /> : part
        }),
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

export function Markdown({
  children,
  cites = [],
  onCite,
}: {
  children: string
  cites?: Citation[]
  onCite?: (i: number) => void
}) {
  const withLinks: Components =
    onCite && cites.length
      ? {
          ...components,
          p: ({ children: c }) => (
            <p className="my-2 first:mt-0 last:mb-0">{withCites(c, cites, onCite)}</p>
          ),
          li: ({ children: c }) => <li>{withCites(c, cites, onCite)}</li>,
        }
      : components
  const math = useMath(children)
  return (
    <ReactMarkdown
      remarkPlugins={math ? [remarkGfm, remarkBreaks, math.remark] : [remarkGfm, remarkBreaks]}
      rehypePlugins={math ? [math.rehype] : []}
      components={withLinks}
      disallowedElements={['img']} // an image URL is a way to smuggle data out
    >
      {children}
    </ReactMarkdown>
  )
}
