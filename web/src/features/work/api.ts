import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api/client'
import type { components } from '@/lib/api/schema'
import { unwrap } from '@/lib/api/unwrap'
import { uploadFile } from '@/features/coach/files'
import { workKeys as K } from './keys'

type S = components['schemas']
export type Work = S['WorkDetail']
export type Session = Work['sessions'][number]
export type Source = S['SourceOut']
export type Claim = S['ClaimOut']
export type Step = S['SessionStepOut']
export type Arg = S['Arg']
export type ScopeItem = S['ScopeItem']
export type TraceStep = S['TraceStep']
export type TracePassage = S['TracePassage']

const PAGE = 50 // ponytail: first page only (works, sources, claims); add "Show more" when one holds more

export const useWorks = () =>
  useQuery({
    queryKey: K.list,
    queryFn: async () =>
      unwrap(await api.GET('/api/v1/works', { params: { query: { limit: PAGE } } })),
  })

export const useWork = (id: string) =>
  useQuery({
    queryKey: K.work(id),
    queryFn: async () =>
      unwrap(await api.GET('/api/v1/works/{work_id}', { params: { path: { work_id: id } } })),
  })

export const useSources = (id: string) =>
  useQuery({
    queryKey: K.sources(id),
    queryFn: async () =>
      unwrap(
        await api.GET('/api/v1/works/{work_id}/sources', {
          params: { path: { work_id: id }, query: { limit: PAGE } },
        }),
      ).items,
  })

/** What the agent stated, each with its sources' ids and the code's check (`verified`). */
export const useClaims = (id: string) =>
  useQuery({
    queryKey: K.claims(id),
    queryFn: async () =>
      unwrap(
        await api.GET('/api/v1/works/{work_id}/claims', {
          params: { path: { work_id: id }, query: { limit: PAGE } },
        }),
      ).items,
  })

export const useSteps = (sessionId: string, at: string) =>
  useQuery({
    queryKey: K.steps(sessionId, at),
    enabled: !!sessionId,
    queryFn: async () =>
      unwrap(
        await api.GET('/api/v1/sessions/{session_id}/steps', {
          params: { path: { session_id: sessionId } },
        }),
      ),
  })

/** A title alone, or with the papers to search (`scope`) and a first message (a session starts at once). */
export type NewWork = string | { title: string; scope?: string[]; message?: string }

export function useCreateWork() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (w: NewWork) =>
      unwrap(await api.POST('/api/v1/works', { body: typeof w === 'string' ? { title: w } : w })),
    onSuccess: () => void qc.invalidateQueries({ queryKey: K.list }),
  })
}

/** For good: its conversation, steps and quotes go too. 409 `session_running` while the agent works. */
export function useDeleteWork() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) =>
      void unwrap(
        await api.DELETE('/api/v1/works/{work_id}', { params: { path: { work_id: id } } }),
      ),
    onSuccess: (_, id) => {
      qc.removeQueries({ queryKey: K.work(id) })
      void qc.invalidateQueries({ queryKey: K.list })
      void qc.invalidateQueries({ queryKey: ['today'] })
    },
  })
}

/** Ask the agent, with files (uploaded first, in order: the agent numbers them): starts a session,
 *  or joins the one running (202). 409 `review_pending` while it waits for a review. */
export function usePostMessage(workId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (m: { message: string; files: File[]; model?: string }) => {
      const ids: string[] = []
      for (const f of m.files) ids.push(await uploadFile({ work: workId }, f))
      return unwrap(
        await api.POST('/api/v1/works/{work_id}/messages', {
          params: { path: { work_id: workId } },
          body: { message: m.message, file_ids: ids.length ? ids : undefined, model: m.model },
        }),
      )
    },
    // returned: the mutation stays pending until the work is read again, so no second send
    onSuccess: () => qc.invalidateQueries({ queryKey: K.work(workId) }),
  })
}

/** Stop the agent, or let a failed session go on from its last step. */
export function useSessionControl(workId: string, action: 'stop' | 'resume') {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (sessionId: string) =>
      void unwrap(
        await api.POST(`/api/v1/sessions/{session_id}/${action}`, {
          params: { path: { session_id: sessionId } },
        }),
      ),
    onSettled: () => qc.invalidateQueries({ queryKey: K.work(workId) }),
  })
}

export type Decision =
  { kind: 'approve' } | { kind: 'edit'; inputs: Arg[] } | { kind: 'reject'; note: string }

/** The person's answer to the step waiting for review; the session's next steps stream as events. */
export const useDecide = (sessionId: string) =>
  useMutation({
    mutationFn: async (d: Decision) => {
      const params = { path: { session_id: sessionId } }
      return unwrap(
        d.kind === 'approve'
          ? await api.POST('/api/v1/sessions/{session_id}/approve', { params })
          : d.kind === 'edit'
            ? await api.POST('/api/v1/sessions/{session_id}/edit', {
                params,
                body: { inputs: d.inputs },
              })
            : await api.POST('/api/v1/sessions/{session_id}/reject', {
                params,
                body: { note: d.note || null },
              }),
      )
    },
  })

/** Replace where the work searches (empty = the whole library). The list updates at once and
 *  goes back if the server refuses (`scope_invalid`). */
export function useSetScope(workId: string) {
  const qc = useQueryClient()
  const key = K.work(workId)
  return useMutation({
    mutationFn: async (scope: ScopeItem[]) =>
      unwrap(
        await api.PATCH('/api/v1/works/{work_id}', {
          params: { path: { work_id: workId } },
          body: { scope: scope.map((p) => p.id) },
        }),
      ),
    onMutate: async (scope) => {
      await qc.cancelQueries({ queryKey: key })
      const before = qc.getQueryData<Work>(key)
      if (before) qc.setQueryData<Work>(key, { ...before, scope })
      return { before }
    },
    onError: (_e, _s, ctx) => ctx?.before && qc.setQueryData(key, ctx.before),
    onSuccess: (w) => qc.setQueryData(key, w),
  })
}

/** What a session read, step by step. `at` changes as the live session moves on, so it is read again. */
export const useTrace = (workId: string, sessionId: string, at: string) =>
  useQuery({
    queryKey: K.trace(workId, sessionId, at),
    placeholderData: keepPreviousData, // the next step's read must not blank the open paper
    enabled: !!sessionId,
    queryFn: async () =>
      unwrap(
        await api.GET('/api/v1/works/{work_id}/sessions/{session_id}/trace', {
          params: { path: { work_id: workId, session_id: sessionId } },
        }),
      ).steps,
  })
