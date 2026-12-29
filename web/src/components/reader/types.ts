/** What the page-text route (B4) returns for one document; the Reader draws from it. Box x, y, w, h are fractions (0-1) of the page. */
export type PageBox = { x: number; y: number; w: number; h: number; text: string }
export type PageData = { n: number; width: number; height: number; text: string; boxes: PageBox[] }
/** `fileUrl` is the API path of the PDF (null for a saved web page); `html` is the saved page (web only). */
export type DocumentPages = { pages: PageData[]; fileUrl: string | null; html?: string | null }
/** A quote to jump to: its page (1-based) and the boxes to highlight. */
export type CitePoint = { page: number; boxes: PageBox[] }
export type FitMode = 'page' | 'width'
