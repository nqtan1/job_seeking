import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api/client'
import type { components } from '@/lib/api/schema'
import { unwrap } from '@/lib/api/unwrap'

type S = components['schemas']
type Run = S['RunOut']

/** A run that has not ended yet (the pages keep following it). */
export const isLive = (status: Run['status']) =>
  status === 'queued' || status === 'running' || status === 'waiting'

/** A run as the screen shows it. The worker commits the last step, then ends the run in a second
 *  transaction: a poll in between says "running" with every step done (the Live view header said
 *  Running under all-Done steps). Show that run as done; polling reads the raw state, so it goes on
 *  until the server's own "done" (with its result and end time) arrives. */
const settled = (run: Run): Run =>
  run.status === 'running' &&
  run.steps.length > 0 &&
  run.steps.every((s) => s.status === 'done' || s.status === 'skipped')
    ? { ...run, status: 'done' }
    : run

/** One flow run as stored (`GET /flow-runs/{id}`), for every screen that shows it: followed while
 *  live (1.5 s; 30 s while it waits for a review), then left alone. */
export const useRun = (id: string | undefined) =>
  useQuery({
    queryKey: ['helper-run', id],
    enabled: !!id,
    queryFn: async () =>
      unwrap(await api.GET('/api/v1/flow-runs/{run_id}', { params: { path: { run_id: id! } } })),
    select: settled,
    refetchInterval: (q) => {
      const status = q.state.data?.status
      if (!status || !isLive(status)) return false
      return status === 'waiting' ? 30_000 : 1_500
    },
  })

/** Approve, edit then approve, or reject what a run waits on (ADR 0052). Refreshes on any outcome
 *  (a 409 means it was already decided or changed): the run, flows, runs, results, and `/today`
 *  (Today, the Inbox and the masthead count). `onDone` runs after a decision the server took. */
export function useReviewRun(onDone?: () => void) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (v: { runId: string; body: S['ReviewIn'] }) =>
      unwrap(
        await api.POST('/api/v1/flow-runs/{run_id}/review', {
          params: { path: { run_id: v.runId } },
          body: v.body,
        }),
      ),
    onSuccess: () => onDone?.(),
    onSettled: () =>
      Promise.all(
        [['helper-run'], ['helper-flows'], ['helper-runs'], ['results'], ['today']].map(
          (queryKey) => qc.invalidateQueries({ queryKey }),
        ),
      ),
  })
}
