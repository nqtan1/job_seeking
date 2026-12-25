import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api/client'
import { unwrap } from '@/lib/api/unwrap'
import { useStepUp } from '@/lib/stepup'

export const PAGE = 25

/* Admin writes need a recent sign-in (server: `require_admin_recent`), through `useStepUp`. If the
 * admin cancels the dialog, the mutation fails with the usual "sign in again" message. */

export const useAdminUsers = (q: string, page: number) =>
  useQuery({
    queryKey: ['admin-users', q, page],
    placeholderData: keepPreviousData,
    queryFn: async () =>
      unwrap(
        await api.GET('/api/v1/admin/users', {
          params: { query: { q: q || undefined, limit: PAGE, offset: page * PAGE } },
        }),
      ),
  })

export const useAdminStats = () =>
  useQuery({
    queryKey: ['admin-stats'],
    queryFn: async () => unwrap(await api.GET('/api/v1/admin/stats')),
  })

export function useSetBlocked() {
  const qc = useQueryClient()
  const stepUp = useStepUp()
  return useMutation({
    mutationFn: (v: { id: string; blocked: boolean }) =>
      stepUp.run(async () => {
        unwrap(
          await api.POST(
            v.blocked
              ? '/api/v1/admin/users/{user_id}/block'
              : '/api/v1/admin/users/{user_id}/unblock',
            { params: { path: { user_id: v.id } } },
          ),
        )
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin-users'] }),
  })
}

export const useAiConsole = () =>
  useQuery({
    queryKey: ['admin-ai'],
    queryFn: async () => unwrap(await api.GET('/api/v1/admin/ai')),
  })

export const useAnswerRatings = () =>
  useQuery({
    queryKey: ['admin-ratings'],
    queryFn: async () => unwrap(await api.GET('/api/v1/admin/answer-ratings')),
  })

export function useSetAiModel() {
  const qc = useQueryClient()
  const stepUp = useStepUp()
  return useMutation({
    mutationFn: (v: { feature: string; provider: string; model: string }) =>
      stepUp.run(async () => {
        unwrap(
          await api.PUT('/api/v1/admin/ai/{feature}', {
            params: { path: { feature: v.feature } },
            body: { provider: v.provider, model: v.model },
          }),
        )
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin-ai'] }),
  })
}

export function useResetAiModel() {
  const qc = useQueryClient()
  const stepUp = useStepUp()
  return useMutation({
    mutationFn: (feature: string) =>
      stepUp.run(async () => {
        unwrap(await api.DELETE('/api/v1/admin/ai/{feature}', { params: { path: { feature } } }))
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin-ai'] }),
  })
}
