/** What the page-text route (B4) returns for one document; the Reader draws from it. Box units are page units. */
export type PageBox = { x: number; y: number; w: number; h: number; text: string }
export type PageData = { n: number; width: number; height: number; text: string; boxes: PageBox[] }
export type DocumentPages = { pages: PageData[]; fileUrl: string }
/** A quote to jump to: its page (1-based) and the boxes to highlight. */
export type CitePoint = { page: number; boxes: PageBox[] }
export type FitMode = 'page' | 'width'
