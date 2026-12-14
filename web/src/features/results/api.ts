import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api/client'
import type { components } from '@/lib/api/schema'
import { unwrap } from '@/lib/api/unwrap'
import { useInvalidating } from '@/lib/query'

type S = components['schemas']
export type Folder = S['Folder']
export type ResultItem = S['ResultItem']
export type Kind = ResultItem['kind']
/** What the folder tree points at: everything, one kind, or one flow's results. */
export type Selection = { kind: Kind | 'all'; flowId?: string }

const RESULTS = ['results']
const PAGE = 20

export const useFolders = () =>
  useQuery({
    queryKey: [...RESULTS, 'folders'],
    queryFn: async () => unwrap(await api.GET('/api/v1/results/folders')),
  })

/** One folder, paged by the last item's date; "all" is one page (newest few of each source).
 *  `q` keeps titles that contain it (searched on the server, not in the loaded pages). */
export const useResults = ({ kind, flowId }: Selection, q: string) =>
  useInfiniteQuery({
    queryKey: [...RESULTS, kind, flowId ?? '', q],
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) =>
      unwrap(
        await api.GET('/api/v1/results', {
          params: {
            query: {
              folder: kind,
              flow_id: flowId,
              before: pageParam,
              limit: PAGE,
              q: q || undefined,
            },
          },
        }),
      ),
    placeholderData: keepPreviousData, // typing a search keeps the list on screen
    getNextPageParam: (last) =>
      kind !== 'all' && last.length === PAGE ? last[last.length - 1].created_at : undefined,
  })

/** "Keep" a run result: saved as a Note (ADR 0046), so it outlives the run sweep. */
export const useKeepAsNote = () =>
  useInvalidating(
    async (note: S['NoteIn']) => unwrap(await api.POST('/api/v1/notes', { body: note })),
    [RESULTS],
  )

/** One note in full, read on demand from Results. */
export const useNote = (id: string) =>
  useQuery({
    queryKey: ['notes', id],
    queryFn: async () =>
      unwrap(await api.GET('/api/v1/notes/{note_id}', { params: { path: { note_id: id } } })),
  })

/** Rate a flow run's result; both null clears it (ADR 0052). */
export const useSetFeedback = () =>
  useInvalidating(
    async (v: { runId: string; body: S['FeedbackIn'] }) =>
      void unwrap(
        await api.PUT('/api/v1/results/{run_id}/feedback', {
          params: { path: { run_id: v.runId } },
          body: v.body,
        }),
      ),
    [RESULTS, ['helper-run']],
  )
