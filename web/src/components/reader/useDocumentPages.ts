import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api/client'
import { unwrap } from '@/lib/api/unwrap'
import type { DocumentPages } from './types'

/** Page text and boxes of one library item, plus a signed link to its PDF or the saved page's html.
 *  `docId` null = disabled. */
export function useDocumentPages(docId: string | null) {
  return useQuery({
    queryKey: ['document-pages', docId],
    enabled: docId !== null,
    queryFn: async (): Promise<DocumentPages> => {
      const r = unwrap(
        await api.GET('/api/v1/library/{doc_id}/pages', {
          params: { path: { doc_id: docId as string } },
        }),
      )
      return { pages: r.pages, fileUrl: r.file_url, html: r.html }
    },
  })
}
