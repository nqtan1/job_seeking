import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api/client'
import type { components } from '@/lib/api/schema'
import { unwrap } from '@/lib/api/unwrap'

/** An app path only: a link from the server never leaves the app. */
export const appPath = (link: string | null | undefined) =>
  link?.startsWith('/') && !link.startsWith('//') ? link : null

/** The user's Assistant conversation (created on first call) and its newest 30 messages, where the
 *  app posts run results and reminders (ADR 0042). Home and the Inbox share the cache. */
export function useAssistantLines() {
  const assistant = useQuery({
    queryKey: ['assistant'],
    retry: false, // a failure leaves the inbox empty, not an error page
    queryFn: async () => unwrap(await api.GET('/api/v1/coach/assistant')),
  })
  const id = assistant.data?.id
  const latest = useQuery({
    queryKey: ['messages', id, 'latest'],
    enabled: !!id,
    queryFn: async () =>
      unwrap(
        await api.GET('/api/v1/coach/conversations/{conversation_id}/messages', {
          params: { path: { conversation_id: id ?? '' }, query: { limit: 30, latest: true } },
        }),
      ),
  })
  return {
    id,
    data: latest.data,
    error: assistant.error ?? latest.error,
    isPending: assistant.isPending || (!!id && latest.isPending),
  }
}

type Today = components['schemas']['TodayOut']

/** The whole day in one request (`GET /today`): needs you (flow and session reviews), running,
 *  results, calendar. Today, the Inbox and the masthead count share it; refreshed every 30 s so a
 *  run that ends or a review that arrives shows without a reload. */
export const useToday = <T = Today>(select?: (today: Today) => T) =>
  useQuery({
    queryKey: ['today'],
    refetchInterval: 30_000,
    queryFn: async () => unwrap(await api.GET('/api/v1/today')),
    select,
  })

/** Flow runs stopped until the user decides (ADR 0052), for the old Home's "Needs you".
 *  ponytail: among the 50 newest waiting runs; the backend has no review filter. */
export const useWaitingReviews = (enabled: boolean) =>
  useQuery({
    queryKey: ['helper-runs', 'reviews'],
    enabled,
    refetchInterval: 30_000,
    queryFn: async () =>
      unwrap(
        await api.GET('/api/v1/flow-runs', { params: { query: { status: 'waiting', limit: 50 } } }),
      ),
    select: (runs) => runs.filter((r) => r.awaiting_review),
  })
