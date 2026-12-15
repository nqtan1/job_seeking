import { ChevronLeft, ChevronRight, Maximize2, MoveHorizontal, ZoomIn, ZoomOut } from 'lucide-react'
import { cn } from 'cn'
import { useReaderText } from './messages'
import { TOOLBAR_PX, ZOOM } from './fit'
import type { FitMode } from './types'

const BTN =
  'inline-flex size-7 cursor-pointer items-center justify-center rounded-(--control-radius) text-soft outline-offset-2 hover:text-ink focus-visible:outline-2 focus-visible:outline-vermilion disabled:cursor-default disabled:opacity-40'

/** Page, fit and zoom controls: real buttons, so Tab and Enter/Space work. */
export function Toolbar(p: {
  page: number
  total: number
  fit: FitMode
  zoom: number
  onPage: (n: number) => void
  onFit: (f: FitMode) => void
  onZoom: (z: number) => void
}) {
  const t = useReaderText()
  const other: FitMode = p.fit === 'page' ? 'width' : 'page'
  return (
    <div
      role="toolbar"
      aria-label={t('reader.toolbar')}
      style={{ height: TOOLBAR_PX }}
      className="flex shrink-0 items-center gap-1 border-b border-rule bg-sheet px-2 font-ui text-xs"
    >
      <button
        type="button"
        className={BTN}
        aria-label={t('reader.prev')}
        disabled={p.page <= 1}
        onClick={() => p.onPage(p.page - 1)}
      >
        <ChevronLeft className="size-4" />
      </button>
      <span aria-live="polite" className="min-w-0 truncate px-1 text-soft">
        {t('reader.page_of', { n: p.page, total: p.total })}
      </span>
      <button
        type="button"
        className={BTN}
        aria-label={t('reader.next')}
        disabled={p.page >= p.total}
        onClick={() => p.onPage(p.page + 1)}
      >
        <ChevronRight className="size-4" />
      </button>
      <span className="ml-auto" />
      <button
        type="button"
        className={cn(BTN, 'w-auto gap-1 px-2')}
        onClick={() => p.onFit(other)}
        aria-label={t(other === 'page' ? 'reader.fit_page' : 'reader.fit_width')}
        title={t(other === 'page' ? 'reader.fit_page' : 'reader.fit_width')}
      >
        {other === 'page' ? (
          <Maximize2 className="size-4" />
        ) : (
          <MoveHorizontal className="size-4" />
        )}
      </button>
      <button
        type="button"
        className={BTN}
        aria-label={t('reader.zoom_out')}
        disabled={p.zoom <= ZOOM.min}
        onClick={() => p.onZoom(p.zoom - ZOOM.step)}
      >
        <ZoomOut className="size-4" />
      </button>
      <button
        type="button"
        className={BTN}
        aria-label={t('reader.zoom_in')}
        disabled={p.zoom >= ZOOM.max}
        onClick={() => p.onZoom(p.zoom + ZOOM.step)}
      >
        <ZoomIn className="size-4" />
      </button>
    </div>
  )
}
