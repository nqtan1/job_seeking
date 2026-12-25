import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api/client'
import type { components } from '@/lib/api/schema'
import { uploadDocument } from '@/lib/api/documents'
import { unwrap } from '@/lib/api/unwrap'
import { useInvalidating } from '@/lib/query'
import { libraryKeys as K } from './keys'
import { isState, type State } from './lib'

export type Graph = components['schemas']['GraphOut']
export type Filters = { group: string; kind: string; state: string; q: string }

const PAGE = 30

// Papers are indexed in the background: the screen follows those whose job is waiting or running.
type Followed = { search_state: State | null }
const follow = (items: Followed[], everyMs: number) =>
  items.some((i) => i.search_state === 'pending') ? everyMs : false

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
              state: isState(f.state) ? f.state : undefined,
              q: f.q || undefined,
              cursor: pageParam,
              limit: PAGE,
            },
          },
        }),
      ),
    placeholderData: keepPreviousData, // typing a search keeps the list on screen
    getNextPageParam: (last) => last.next ?? undefined,
    refetchInterval: (q) => follow(q.state.data?.pages.flatMap((p) => p.items) ?? [], 4_000),
  })

export const useItem = (id: string) =>
  useQuery({
    queryKey: K.item(id),
    enabled: !!id,
    queryFn: async () =>
      unwrap(await api.GET('/api/v1/library/{doc_id}', { params: { path: { doc_id: id } } })),
    // slower than the list: this answer carries the pages of the paper
    refetchInterval: (q) => follow(q.state.data ? [q.state.data] : [], 15_000),
  })

/** How many papers are in each state. */
export const useIndex = () =>
  useQuery({
    queryKey: K.index,
    queryFn: async () => unwrap(await api.GET('/api/v1/library/index')),
    refetchInterval: (q) => (q.state.data?.pending ? 5_000 : false),
  })

/** How far the graph across the papers is built (another service: asked apart, less often). */
export const useGraph = () => {
  const pending = useIndex().data?.pending
  return useQuery({
    queryKey: K.graph,
    queryFn: async () => unwrap(await api.GET('/api/v1/library/graph')),
    refetchInterval: (q) => (pending || q.state.data?.status === 'building' ? 20_000 : false),
  })
}

export const useCollections = () =>
  useQuery({
    queryKey: K.collections,
    queryFn: async () => unwrap(await api.GET('/api/v1/library/collections')),
  })

export type ScopeItem = components['schemas']['ScopeItem']

/** The names behind the ids a flow keeps; one not named yet shows as `…`. */
export function useScopeNames(ids: string[]) {
  const q = useQuery({
    queryKey: K.scope(ids),
    enabled: ids.length > 0,
    placeholderData: keepPreviousData,
    queryFn: async () =>
      unwrap(await api.GET('/api/v1/library/scope', { params: { query: { ids } } })),
  })
  const items = ids.map(
    (id): ScopeItem => q.data?.find((s) => s.id === id) ?? { id, title: '…', kind: 'paper' },
  )
  return { items, error: q.error }
}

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

export const useRenameItem = (id: string) =>
  useInvalidating(
    async (title: string) =>
      unwrap(
        await api.PATCH('/api/v1/library/{doc_id}', {
          params: { path: { doc_id: id } },
          body: { title },
        }),
      ),
    [[...K.all], ['works']],
  )

/** Try again to make a paper searchable by the agents. */
export const useRetryIndex = () =>
  useInvalidating(
    async (id: string) =>
      unwrap(
        await api.POST('/api/v1/library/{doc_id}/index', { params: { path: { doc_id: id } } }),
      ),
    ALL,
  )

/** Go on with the graph when nothing is working on it. */
export const useBuildGraph = () =>
  useInvalidating(async () => void unwrap(await api.POST('/api/v1/library/graph')), [[...K.graph]])

type Target = { document_ids: string[] } | { collection_id: string }

/** Which papers the agents may read (ADR 0080): off leaves the search index, on is indexed again. */
export const useForAgents = () =>
  useInvalidating(
    async (v: Target & { on: boolean }) =>
      unwrap(await api.POST('/api/v1/library/for-agents', { body: v })),
    ALL,
  )

/** Whether a new paper is indexed by itself; kept on the account. */
export const useSetIndexNew = () =>
  useInvalidating(
    async (index_new_papers: boolean) =>
      void unwrap(await api.PATCH('/api/v1/me/preferences', { body: { index_new_papers } })),
    [['me']],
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
