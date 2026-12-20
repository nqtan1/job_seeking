import { api } from '@/lib/api/client'
import type { components } from '@/lib/api/schema'
import { unwrap } from '@/lib/api/unwrap'
import { useInvalidating } from '@/lib/query'

type S = components['schemas']
export type ResultItem = S['ResultItem']

const RESULTS = ['results']

/** "Keep" a run result: saved as a Note (ADR 0046), so it outlives the run sweep. */
export const useKeepAsNote = () =>
  useInvalidating(
    async (note: S['NoteIn']) => unwrap(await api.POST('/api/v1/notes', { body: note })),
    [RESULTS],
  )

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
