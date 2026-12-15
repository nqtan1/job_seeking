import { useEffect, useState } from 'react'
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist'
import { ErrorMessage } from '@/components/ErrorMessage'
import { HighlightLayer } from './HighlightLayer'
import { boxStyle } from './fit'
import type { CitePoint, PageData } from './types'

/** pdf.js and its worker load here, on first use: the first-page bundle never contains them.
 *  The worker is a file of our own origin (the `?url` import emits it as an asset). */
async function openPdf(url: string): Promise<PDFDocumentLoadingTask> {
  const [pdfjs, worker] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ])
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default
  return pdfjs.getDocument({ url })
}

function Canvas({ pdf, n, scale }: { pdf: PDFDocumentProxy; n: number; scale: number }) {
  const [el, setEl] = useState<HTMLCanvasElement | null>(null)
  useEffect(() => {
    if (!el) return
    let task: { cancel: () => void; promise: Promise<unknown> } | undefined
    let gone = false
    void pdf.getPage(n).then((page) => {
      if (gone) return
      const viewport = page.getViewport({ scale })
      el.width = viewport.width
      el.height = viewport.height
      task = page.render({ canvas: el, viewport })
      task.promise.catch(() => {}) // a cancelled render rejects: that is the zoom changing
    })
    return () => {
      gone = true
      task?.cancel()
    }
  }, [el, pdf, n, scale])
  return <canvas ref={setEl} aria-hidden className="absolute inset-0 size-full" />
}

/** Invisible text over the page, one span per box: this is what the reader can select and quote. */
function TextLayer({ page }: { page: PageData }) {
  return (
    <>
      {page.boxes.map((b, i) => (
        <span
          key={i}
          className="absolute overflow-hidden whitespace-pre text-transparent selection:bg-mark/80 selection:text-transparent"
          style={{
            ...boxStyle(b),
            // a line's height as a share of the page width (boxes are fractions of each side)
            fontSize: `${b.h * (page.height / page.width) * 90}cqw`,
          }}
        >
          {b.text}
        </span>
      ))}
    </>
  )
}

export function PdfPages(p: {
  pages: PageData[]
  fileUrl: string
  /** CSS width of one page. */
  width: string
  zoom: number
  cite?: CitePoint
  onMount: (n: number, el: HTMLElement | null) => void
}) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null)
  const [error, setError] = useState<unknown>(null)
  useEffect(() => {
    let gone = false
    let task: PDFDocumentLoadingTask | undefined
    openPdf(p.fileUrl)
      .then((t) => {
        task = t
        if (gone) void t.destroy()
        return t.promise
      })
      .then(
        (d) => !gone && setPdf(d),
        (e: unknown) => !gone && setError(e),
      )
    return () => {
      gone = true
      void task?.destroy()
    }
  }, [p.fileUrl])
  return (
    <>
      <ErrorMessage error={error} />
      {p.pages.map((page) => (
        <div
          key={page.n}
          ref={(el) => p.onMount(page.n, el)}
          data-page={page.n}
          className="relative mx-auto mb-3.5 shrink-0 bg-sheet shadow-sm [container-type:inline-size]"
          style={{ width: p.width, aspectRatio: `${page.width} / ${page.height}` }}
        >
          {pdf && <Canvas pdf={pdf} n={page.n} scale={1.5 * p.zoom} />}
          <TextLayer page={page} />
          {p.cite?.page === page.n && <HighlightLayer boxes={p.cite.boxes} />}
        </div>
      ))}
    </>
  )
}
