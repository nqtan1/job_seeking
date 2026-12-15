import type { FitMode } from './types'

export const TOOLBAR_PX = 37
/** Space left around a page inside the frame (14 px above and below). */
export const FRAME_PAD_PX = 28
/** A4 aspect, the preview's reference page: 600 x 848. */
const A4_RATIO = 600 / 848
export const ZOOM = { min: 0.5, max: 3, step: 0.25 }

/** Width of one page that shows the whole page inside a frame `height` px tall. */
export const pagePx = (height: number) =>
  Math.round((height - TOOLBAR_PX - FRAME_PAD_PX) * A4_RATIO)

/** CSS width of a page: a pixel width for "Whole page", the scroll area's width for "Page width". */
export const pageWidthCss = (fit: FitMode, height: number, zoom: number) =>
  fit === 'page'
    ? `${Math.round(pagePx(height) * zoom)}px`
    : `calc((100cqw - ${FRAME_PAD_PX}px) * ${zoom})`

export const clampZoom = (z: number) => Math.min(ZOOM.max, Math.max(ZOOM.min, z))

/** A box in page units → percentages of the page, so it follows any page width. */
export const boxStyle = (
  b: { x: number; y: number; w: number; h: number },
  w: number,
  h: number,
) => ({
  left: `${(b.x / w) * 100}%`,
  top: `${(b.y / h) * 100}%`,
  width: `${(b.w / w) * 100}%`,
  height: `${(b.h / h) * 100}%`,
})
