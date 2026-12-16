import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api/client'
import type { components } from '@/lib/api/schema'
import { unwrap } from '@/lib/api/unwrap'
import { workKeys as K } from './keys'

type S = components['schemas']
export type Work = S['WorkDetail']
export type Source = S['SourceOut']
export type Claim = S['ClaimOut']
export type Step = S['SessionStepOut']
export type Arg = S['Arg']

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

export function useCreateWork() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (title: string) =>
      unwrap(await api.POST('/api/v1/works', { body: { title } })),
    onSuccess: () => void qc.invalidateQueries({ queryKey: K.list }),
  })
}

/** Ask the agent: starts a session (202). 409 `session_running` / `review_pending` while the last
 *  one still runs or waits for a review. */
export function usePostMessage(workId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (message: string) =>
      unwrap(
        await api.POST('/api/v1/works/{work_id}/messages', {
          params: { path: { work_id: workId } },
          body: { message },
        }),
      ),
    onSuccess: () => void qc.invalidateQueries({ queryKey: K.work(workId) }),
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
