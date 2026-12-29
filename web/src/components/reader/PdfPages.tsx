import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useState } from 'react'
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist'
import { Skeleton } from '@/components/Skeleton'
import { ErrorMessage } from '@/components/ErrorMessage'
import { fileQuery } from '@/lib/files'
import { HighlightLayer } from './HighlightLayer'
import { boxStyle } from './fit'
import { useReaderText } from './messages'
import type { CitePoint, PageData } from './types'

/** pdf.js and its worker load here, on first use: the first-page bundle never contains them.
 *  The worker is a file of our own origin (the `?url` import emits it as an asset). */
async function openPdf(file: Blob): Promise<PDFDocumentLoadingTask> {
  const [pdfjs, worker] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ])
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default
  return pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) })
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

/** The open file, or why it did not open. */
/** `path`: the file's API path (it needs the sign-in, so pdf.js gets the bytes, not an address). */
function usePdf(path: string) {
  const qc = useQueryClient()
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null)
  const [error, setError] = useState<unknown>(null)
  useEffect(() => {
    let gone = false
    let task: PDFDocumentLoadingTask | undefined
    qc.fetchQuery(fileQuery(path))
      .then(openPdf)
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
  }, [qc, path])
  return { pdf, error }
}

/** A page's size and its text with where it stands, read from the file itself. */
async function readPage(pdf: PDFDocumentProxy, n: number): Promise<PageData> {
  const page = await pdf.getPage(n)
  const view = page.getViewport({ scale: 1 })
  const { width, height } = view
  const { items } = await page.getTextContent()
  const boxes = items.flatMap((i) => {
    if (!('str' in i) || !i.str.trim()) return []
    const [x, y] = [i.transform[4] as number, i.transform[5] as number]
    const [x1, y1] = view.convertToViewportPoint(x, y)
    const [x2, y2] = view.convertToViewportPoint(x + i.width, y + i.height)
    return [
      {
        x: Math.min(x1, x2) / width,
        y: Math.min(y1, y2) / height,
        w: Math.abs(x2 - x1) / width,
        h: Math.abs(y2 - y1) / height,
        text: i.str,
      },
    ]
  })
  return { n, width, height, boxes, text: boxes.map((b) => b.text).join(' ') }
}

const ignore = () => {}

/** A PDF by its link alone, drawn by us: a phone's browser often shows none in an iframe. */
export function PdfView({ url, title }: { url: string; title: string }) {
  const t = useReaderText()
  const { pdf, error } = usePdf(url)
  const [pages, setPages] = useState<PageData[]>([])
  const [failed, setFailed] = useState<unknown>(null)
  useEffect(() => {
    if (!pdf) return
    let gone = false
    const read = async () => {
      // one by one: the first page shows while a long file is still being read
      for (let n = 1; n <= pdf.numPages && !gone; n++) {
        const page = await readPage(pdf, n)
        if (!gone) setPages((all) => [...all.slice(0, n - 1), page])
      }
    }
    read().catch((e: unknown) => !gone && setFailed(e))
    return () => {
      gone = true
    }
  }, [pdf])
  const wrong = error ?? failed
  if (!pages.length && !wrong)
    return (
      <div role="status" aria-label={t('reader.loading')}>
        <Skeleton className="h-60 w-full" />
      </div>
    )
  return (
    <>
      <ErrorMessage error={wrong} />
      {pages.length > 0 && (
        <div
          role="group"
          aria-label={title}
          tabIndex={0}
          className="max-h-[70dvh] shrink-0 overflow-y-auto border border-rule bg-paper [container-type:inline-size] focus-visible:outline-2 focus-visible:outline-vermilion"
        >
          {pages.map((page) => (
            <Page key={page.n} page={page} pdf={pdf} width="100cqw" zoom={1.5} onMount={ignore} />
          ))}
        </div>
      )}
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
  const { pdf, error } = usePdf(p.fileUrl)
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
