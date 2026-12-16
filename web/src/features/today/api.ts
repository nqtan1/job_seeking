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

/** The ask box: a question becomes a new work (its title); the caller opens it. */
export const useStartWork = () =>
  useMutation({
    mutationFn: async (title: string) =>
      unwrap(await api.POST('/api/v1/works', { body: { title } })),
  })
