import { useQuery } from '@tanstack/react-query'
import { fetchMessages } from './api'

const EVERY_MS = 10_000

/** The Assistant conversation is also answered on Telegram: while it is open, the tab visible and
 *  nothing streaming here, look for new messages. */
export function useFollowShared(id: string | undefined, kind: string | undefined, busy: boolean) {
  const shared = kind === 'assistant'
  useQuery({
    queryKey: ['messages', id],
    enabled: !!id && shared && !busy,
    queryFn: () => fetchMessages(id!),
    refetchInterval: EVERY_MS, // paused by TanStack while the tab is hidden
  })
  return shared
}
