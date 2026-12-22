import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api/client'
import { uploadDocument } from '@/lib/api/documents'
import { unwrap } from '@/lib/api/unwrap'
import { useInvalidating } from '@/lib/query'
import { libraryKeys as K } from './keys'

export type Filters = { group: string; kind: string; q: string }

const PAGE = 30

export const useLibrary = (f: Filters) =>
  useInfiniteQuery({
    queryKey: K.list(f),
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) =>
      unwrap(
        await api.GET('/api/v1/library', {
          params: {
            query: {
              group: f.group || undefined,
              kind: (f.kind || undefined) as 'paper' | 'web' | undefined,
              q: f.q || undefined,
              cursor: pageParam,
              limit: PAGE,
            },
          },
        }),
      ),
    placeholderData: keepPreviousData, // typing a search keeps the list on screen
    getNextPageParam: (last) => last.next ?? undefined,
  })

export const useItem = (id: string) =>
  useQuery({
    queryKey: K.item(id),
    enabled: !!id,
    queryFn: async () =>
      unwrap(await api.GET('/api/v1/library/{doc_id}', { params: { path: { doc_id: id } } })),
  })

export const useCollections = () =>
  useQuery({
    queryKey: K.collections,
    queryFn: async () => unwrap(await api.GET('/api/v1/library/collections')),
  })

export const useTidy = () =>
  useQuery({
    queryKey: K.tidy,
    queryFn: async () => unwrap(await api.GET('/api/v1/library/tidy')),
  })

const COLLECTIONS = [[...K.collections], [...K.all, 'item']]

export const useCreateCollection = () =>
  useInvalidating(
    async (name: string) =>
      unwrap(await api.POST('/api/v1/library/collections', { body: { name } })),
    COLLECTIONS,
  )

export const useDeleteCollection = () =>
  useInvalidating(
    async (id: string) =>
      unwrap(
        await api.DELETE('/api/v1/library/collections/{collection_id}', {
          params: { path: { collection_id: id } },
        }),
      ),
    COLLECTIONS,
  )

/** Put an item in a collection, or take it out. */
export const useToggleMember = () =>
  useInvalidating(async (v: { collectionId: string; docId: string; member: boolean }) => {
    const path = { collection_id: v.collectionId }
    return unwrap(
      v.member
        ? await api.DELETE('/api/v1/library/collections/{collection_id}/items/{document_id}', {
            params: { path: { ...path, document_id: v.docId } },
          })
        : await api.POST('/api/v1/library/collections/{collection_id}/items', {
            params: { path },
            body: { document_id: v.docId },
          }),
    )
  }, COLLECTIONS)

const ALL = [[...K.all]]

/** For good: the file, its index and the quotes the works took from it. */
export const useDeleteItem = () =>
  useInvalidating(
    async (id: string) =>
      unwrap(await api.DELETE('/api/v1/library/{doc_id}', { params: { path: { doc_id: id } } })),
    [[...K.all], ['works']],
  )

export const useTidyAnswer = (answer: 'accept' | 'dismiss') =>
  useInvalidating(async (id: string) => {
    const init = { params: { path: { suggestion_id: id } } }
    return unwrap(
      answer === 'accept'
        ? await api.POST('/api/v1/library/tidy/{suggestion_id}/accept', init)
        : await api.POST('/api/v1/library/tidy/{suggestion_id}/dismiss', init),
    )
  }, ALL)

/** Upload a paper (PDF) through the documents route; the worker reads its pages afterwards. */
export const useUploadPaper = () =>
  useInvalidating((file: File) => uploadDocument('paper', file), ALL)
