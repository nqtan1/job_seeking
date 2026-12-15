import { useQuery } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Skeleton } from '@/components/Skeleton'
import { PdfPages } from './PdfPages'
import { Toolbar } from './Toolbar'
import { clampZoom, pageWidthCss } from './fit'
import { useReaderText } from './messages'
import type { CitePoint, DocumentPages, FitMode } from './types'
import { useDocumentPages } from './useDocumentPages'

/** A saved web page: no scripts, no same-origin access (empty `sandbox`), shown from its text. */
function WebPage({ url }: { url: string }) {
  const t = useReaderText()
  const html = useQuery({
    queryKey: ['document-web', url],
    queryFn: async () => (await fetch(url)).text(),
  })
  if (html.error) return <ErrorMessage error={html.error} />
  if (html.data === undefined) return <Skeleton className="h-full w-full" />
  return (
    <iframe
      title={t('reader.web_title')}
      sandbox=""
      referrerPolicy="no-referrer"
      srcDoc={html.data}
      className="size-full border-0 bg-sheet"
    />
  )
}

/** Document viewer in a fixed-height frame. `mode` sets the first fit: 'fit' = whole page, 'preview' = page width.
 *  `data` skips the fetch (tests, or a parent that already holds the pages). */
export function Reader({
  docId,
  cite,
  mode = 'fit',
  height,
  onQuote,
  kind = 'pdf',
  data,
}: {
  docId: string
  cite?: CitePoint
  mode?: 'fit' | 'preview'
  height: number
  onQuote?: (text: string) => void
  kind?: 'pdf' | 'web'
  data?: DocumentPages
}) {
  const t = useReaderText()
  const query = useDocumentPages(data ? null : docId)
  const doc = data ?? query.data
  const [fit, setFit] = useState<FitMode>(mode === 'fit' ? 'page' : 'width')
  const [zoom, setZoom] = useState(1)
  const [page, setPage] = useState(1)
  const els = useRef(new Map<number, HTMLElement>())
  const go = useCallback((n: number) => {
    setPage(n)
    els.current.get(n)?.scrollIntoView?.({ block: 'start' })
  }, [])
  // A new citation moves the page counter now (during render) and scrolls once the pages are drawn.
  const [seen, setSeen] = useState(cite)
  if (cite !== seen) {
    setSeen(cite)
    if (cite) setPage(cite.page)
  }
  useEffect(() => {
    if (cite) els.current.get(cite.page)?.scrollIntoView?.({ block: 'start' })
  }, [cite, doc])
  const quote = () => {
    const text = window.getSelection()?.toString().trim()
    if (text) onQuote?.(text)
  }
  let body
  if (kind === 'web' && doc) body = <WebPage url={doc.fileUrl} />
  else if (!doc && query.error) body = <ErrorMessage error={query.error} />
  else if (!doc)
    body = (
      <div role="status" aria-label={t('reader.loading')}>
        <Skeleton className="mx-auto h-64 w-3/4" />
      </div>
    )
  else if (!doc.pages.length) body = <p className="p-4 text-sm text-soft">{t('reader.empty')}</p>
  else
    body = (
      <PdfPages
        pages={doc.pages}
        fileUrl={doc.fileUrl}
        width={pageWidthCss(fit, height, zoom)}
        zoom={zoom}
        cite={cite}
        onMount={(n, el) => (el ? els.current.set(n, el) : els.current.delete(n))}
      />
    )
  return (
    <section
      aria-label={t('reader.label')}
      style={{ height }}
      className="flex flex-col overflow-hidden border border-rule bg-paper"
    >
      <Toolbar
        page={page}
        total={doc?.pages.length ?? 0}
        fit={fit}
        zoom={zoom}
        onPage={go}
        onFit={setFit}
        onZoom={(z) => setZoom(clampZoom(z))}
      />
      <div
        tabIndex={0}
        onMouseUp={quote}
        onKeyUp={(e) => e.shiftKey && quote()}
        className="min-h-0 flex-1 overflow-auto px-3.5 pt-3.5 outline-offset-[-2px] focus-visible:outline-2 focus-visible:outline-vermilion [container-type:inline-size]"
      >
        {body}
      </div>
    </section>
  )
}
