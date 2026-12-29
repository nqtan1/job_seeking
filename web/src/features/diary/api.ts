import {
  useInfiniteQuery,
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { api } from '@/lib/api/client'
import type { components } from '@/lib/api/schema'
import { unwrap } from '@/lib/api/unwrap'
import { dayAfter, timezone, type Page, type Period, type Settings } from './lib'

const KEYS = {
  lists: ['diary', 'list'] as const,
  now: ['diary', 'now'] as const,
  page: (id: string) => ['diary', 'page', id] as const,
  settings: ['diary', 'settings'] as const,
  edit: (id: string) => ['diary', 'edit', id] as const,
}
const POLL_MS = 2_000

export const usePages = (limit = 20) =>
  useInfiniteQuery({
    queryKey: [...KEYS.lists, limit],
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) =>
      unwrap(await api.GET('/api/v1/diary', { params: { query: { before: pageParam, limit } } })),
    getNextPageParam: (last) => last.next_before ?? undefined,
    // a page being written changes by itself
    refetchInterval: (q) =>
      q.state.data?.pages.some((p) => p.items.some((i) => i.status === 'writing'))
        ? POLL_MS
        : false,
  })

export const useNow = (period: Period) =>
  useQuery({
    queryKey: [...KEYS.now, period],
    queryFn: async () =>
      unwrap(
        await api.GET('/api/v1/diary/now', {
          params: { query: { period, timezone: timezone() } },
        }),
      ),
  })

export const usePage = (id: string) =>
  useQuery({
    queryKey: KEYS.page(id),
    queryFn: async () =>
      unwrap(await api.GET('/api/v1/diary/{page_id}', { params: { path: { page_id: id } } })),
    refetchInterval: (q) => (q.state.data?.status === 'writing' ? POLL_MS : false),
  })

/** Writes a page, or writes it again; gives its id. */
export function useWrite() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (v: { period: Period; on: string }) =>
      unwrap(await api.POST('/api/v1/diary', { body: { ...v, timezone: timezone() } })).page_id,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['diary'] }),
  })
}

/** The page of the period that holds `on`, if one is written: asked before writing an earlier one,
 *  so that a page with an edited summary is opened, not written over. */
export async function findPage(period: Period, on: string): Promise<string | undefined> {
  const list = unwrap(
    await api.GET('/api/v1/diary', { params: { query: { before: dayAfter(on), limit: 50 } } }),
  )
  return list.items.find((p) => p.period === period && p.starts_on <= on && on <= p.ends_on)?.id
}

type Patch = components['schemas']['DiaryPagePatch']

const patch = async (id: string, body: Patch) =>
  unwrap(
    await api.PATCH('/api/v1/diary/{page_id}', {
      params: { path: { page_id: id } },
      body, // only the fields sent change
    }),
  )

/** The edited summary; `null` brings the written one back. */
export function useEditSummary(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationKey: KEYS.edit(id),
    mutationFn: (edited_summary: string | null) => patch(id, { edited_summary }),
    onSuccess: (page) => {
      qc.setQueryData(KEYS.page(id), page)
      void qc.invalidateQueries({ queryKey: KEYS.lists })
    },
  })
}

/** An edit is on its way: a rewrite started now would replace it without asking. */
export const useSavingEdit = (id: string) => useIsMutating({ mutationKey: KEYS.edit(id) }) > 0

/** Own words typed but not saved yet, by page: they outlive the screen, not a reload. */
export const unsaved = new Map<string, string>()

/** Saves one after the other, so an older text never lands on a newer one. */
export function useSaveOwnWords(id: string) {
  const qc = useQueryClient()
  return useMutation({
    scope: { id: `diary-own-${id}` },
    mutationFn: (own_words: string) => patch(id, { own_words }),
    // the cached page follows, so coming back never shows the older text
    onSuccess: (_, own_words) => {
      if (unsaved.get(id) === own_words) unsaved.delete(id)
      qc.setQueryData<Page>(KEYS.page(id), (old) => old && { ...old, own_words })
    },
  })
}

export function useDeletePage() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) =>
      void unwrap(
        await api.DELETE('/api/v1/diary/{page_id}', { params: { path: { page_id: id } } }),
      ),
    onSuccess: (_, id) => {
      qc.removeQueries({ queryKey: KEYS.page(id) })
      void qc.invalidateQueries({ queryKey: KEYS.lists })
      void qc.invalidateQueries({ queryKey: KEYS.now })
    },
  })
}

export const useSettings = () =>
  useQuery({
    queryKey: KEYS.settings,
    queryFn: async () => unwrap(await api.GET('/api/v1/diary/settings')),
  })

export function useSaveSettings() {
  const qc = useQueryClient()
  return useMutation({
    scope: { id: 'diary-settings' },
    mutationFn: async (body: Settings) => unwrap(await api.PUT('/api/v1/diary/settings', { body })),
    onSuccess: (saved) => {
      qc.setQueryData(KEYS.settings, saved)
      // what counts may have changed
      void qc.invalidateQueries({ queryKey: KEYS.now })
    },
  })
}
