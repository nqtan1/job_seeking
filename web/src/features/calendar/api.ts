import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api/client'
import { unwrap } from '@/lib/api/unwrap'

/** The person's Google events and planned blocks between two moments (the server reads Google
 *  live and caches a minute); the key is the range, so a view change is a new, cached read. */
export const useCalendar = (start: Date, end: Date) =>
  useQuery({
    queryKey: ['calendar', start.toISOString(), end.toISOString()],
    refetchInterval: 60_000,
    queryFn: async () =>
      unwrap(
        await api.GET('/api/v1/calendar', {
          params: { query: { start: start.toISOString(), end: end.toISOString() } },
        }),
      ),
  })
