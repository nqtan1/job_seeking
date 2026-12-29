import { lazy, Suspense } from 'react'
import { Skeleton } from '@/components/Skeleton'

const PdfView = lazy(() => import('./PdfPages').then((m) => ({ default: m.PdfView })))

/** A PDF shown in place by its API path (`url`). pdf.js draws it: Chrome on Android shows no PDF in an iframe.
 *  It loads only when a PDF is opened. */
export const PdfPreview = ({ url, title }: { url: string; title: string }) => (
  <Suspense fallback={<Skeleton className="h-60 w-full" />}>
    <PdfView key={url} url={url} title={title} />
  </Suspense>
)
