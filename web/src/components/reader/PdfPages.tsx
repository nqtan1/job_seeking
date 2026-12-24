import { useCallback, useEffect, useState } from 'react'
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

/** True while the page is on screen or within one screen of it: only those are drawn, so a long
 *  paper costs no more than a short one. */
function useNear(el: HTMLElement | null) {
  const [near, setNear] = useState(false)
  useEffect(() => {
    if (!el) return
    const eye = new IntersectionObserver((seen) => setNear(seen.at(-1)!.isIntersecting), {
      root: el.parentElement, // the reader's scroll area
      rootMargin: '100% 0px',
    })
    eye.observe(el)
    return () => eye.disconnect()
  }, [el])
  return near
}

/** One page: its picture, its text and the cited quote. Off screen the browser skips it whole
 *  (`content-visibility`); its shape is fixed, so the scroll never jumps. */
function Page(p: {
  page: PageData
  pdf: PDFDocumentProxy | null
  width: string
  zoom: number
  cite?: CitePoint
  onMount: (n: number, el: HTMLElement | null) => void
}) {
  const { page, onMount } = p
  const [el, setEl] = useState<HTMLElement | null>(null)
  const near = useNear(el)
  // told at once, not from an effect: the reader scrolls to a cited page as soon as the pages exist
  const mount = useCallback(
    (node: HTMLElement | null) => {
      setEl(node)
      onMount(page.n, node)
    },
    [page.n, onMount],
  )
  return (
    <div
      ref={mount}
      data-page={page.n}
      className="relative mx-auto mb-3.5 shrink-0 bg-sheet shadow-sm [container-type:inline-size] [content-visibility:auto]"
      style={{ width: p.width, aspectRatio: `${page.width} / ${page.height}` }}
    >
      {p.pdf && near && <Canvas pdf={p.pdf} n={page.n} scale={1.5 * p.zoom} />}
      <TextLayer page={page} />
      {p.cite?.page === page.n && <HighlightLayer boxes={p.cite.boxes} />}
    </div>
  )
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
        <Page
          key={page.n}
          page={page}
          pdf={pdf}
          width={p.width}
          zoom={p.zoom}
          cite={p.cite}
          onMount={p.onMount}
        />
      ))}
    </>
  )
}
