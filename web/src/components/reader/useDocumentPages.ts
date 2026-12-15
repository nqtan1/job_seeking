import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api/client'
import { unwrap } from '@/lib/api/unwrap'
import type { DocumentPages } from './types'

// The B4 route is not in schema.d.ts yet: this one cast goes when the lead regenerates it.
type Get = (
  path: string,
  init: { params: { path: { doc_id: string } } },
) => Promise<{ data?: DocumentPages; error?: unknown }>

/** Page text and boxes of one document, plus a signed link to its file. `docId` null = disabled. */
export function useDocumentPages(docId: string | null) {
  return useQuery({
    queryKey: ['document-pages', docId],
    enabled: docId !== null,
    queryFn: async () =>
      unwrap(
        await (api.GET as unknown as Get)('/api/v1/documents/{doc_id}/pages', {
          params: { path: { doc_id: docId as string } },
        }),
      ),
  })
}
