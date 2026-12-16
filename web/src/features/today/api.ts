import { useMutation, useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api/client'
import { unwrap } from '@/lib/api/unwrap'
import { todayKeys as K } from './keys'

/** The whole day in one request: needs you, running, results, calendar (each line with its link).
 *  Refreshed every 30 s so a run that ends or a review that arrives shows without a reload. */
export const useBrief = () =>
  useQuery({
    queryKey: K.brief,
    refetchInterval: 30_000,
    queryFn: async () => unwrap(await api.GET('/api/v1/today')),
  })

/** The ask box: a question becomes a new work (titled with it) and its first message, which
 *  starts the agent session; the caller opens the work to watch it. */
export const useStartWork = () =>
  useMutation({
    mutationFn: async (question: string) => {
      const work = unwrap(
        await api.POST('/api/v1/works', { body: { title: question.slice(0, 200) } }),
      )
      unwrap(
        await api.POST('/api/v1/works/{work_id}/messages', {
          params: { path: { work_id: work.id } },
          body: { message: question },
        }),
      )
      return work
    },
  })
