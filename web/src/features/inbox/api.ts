import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api/client'
import type { components } from '@/lib/api/schema'
import { unwrap } from '@/lib/api/unwrap'
import { inboxKeys as K } from './keys'

type S = components['schemas']
export type Run = S['RunOut']
export type TodayItem = S['TodayItem']
export type SessionStep = S['SessionStepOut']

export const useRun = (id: string) =>
  useQuery({
    queryKey: K.run(id),
    queryFn: async () =>
      unwrap(await api.GET('/api/v1/flow-runs/{run_id}', { params: { path: { run_id: id } } })),
  })

/** The reviews waiting for you, flow runs and agent sessions, soonest expiry first (one request). */
export const useNeedsYou = () =>
  useQuery({
    queryKey: K.today,
    refetchInterval: 30_000,
    queryFn: async () => unwrap(await api.GET('/api/v1/today')),
    select: (today) => today.needs_you,
  })

export const useSessionSteps = (sessionId: string) =>
  useQuery({
    queryKey: K.steps(sessionId),
    queryFn: async () =>
      unwrap(
        await api.GET('/api/v1/sessions/{session_id}/steps', {
          params: { path: { session_id: sessionId } },
        }),
      ),
  })

/** Is the inbox mirrored to Telegram (a linked chat)? Hidden when connections are unavailable. */
export const useTelegramLinked = (enabled: boolean) =>
  useQuery({
    queryKey: K.connections,
    enabled,
    retry: false,
    queryFn: async () => unwrap(await api.GET('/api/v1/connections')),
    select: (c) =>
      c.telegram_available
        ? c.items.some((i) => i.provider === 'telegram' && i.status === 'active')
        : null,
  })

/** Refresh on any outcome: a 409 means it was already decided, so what the server has now shows.
 *  `onDone` is the hook's own callback: it still runs once the decided item has left the page. */
function useDecide<V>(
  fn: (v: V) => Promise<unknown>,
  keys: (v: V) => unknown[][],
  onDone: () => void,
) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSuccess: onDone,
    onSettled: (_d, _e, v) =>
      Promise.all(keys(v).map((queryKey) => qc.invalidateQueries({ queryKey }))),
  })
}

export const useDecideFlow = (onDone: () => void) =>
  useDecide(
    async (v: { runId: string; body: S['ReviewIn'] }) =>
      unwrap(
        await api.POST('/api/v1/flow-runs/{run_id}/review', {
          params: { path: { run_id: v.runId } },
          body: v.body,
        }),
      ),
    () => [K.runs, ['helper-run'], K.results, K.today],
    onDone,
  )

export type SessionDecision =
  | { sessionId: string; decision: 'approve' }
  | { sessionId: string; decision: 'edit'; inputs: S['Arg'][] }
  | { sessionId: string; decision: 'reject'; note?: string }

/** Approve, edit then approve, or reject a session's waiting step: the work goes on. */
export const useDecideSession = (onDone: () => void) =>
  useDecide(
    async (v: SessionDecision) => {
      const path = { params: { path: { session_id: v.sessionId } } }
      if (v.decision === 'approve')
        return unwrap(await api.POST('/api/v1/sessions/{session_id}/approve', path))
      if (v.decision === 'edit')
        return unwrap(
          await api.POST('/api/v1/sessions/{session_id}/edit', {
            ...path,
            body: { inputs: v.inputs },
          }),
        )
      return unwrap(
        await api.POST('/api/v1/sessions/{session_id}/reject', {
          ...path,
          body: { note: v.note || null },
        }),
      )
    },
    (v) => [K.today, K.steps(v.sessionId), K.works],
    onDone,
  )
