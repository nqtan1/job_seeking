import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { registerMessages } from '@/i18n'
import { steps } from '@/i18n/messages/steps'
import { api } from '@/lib/api/client'
import type { components } from '@/lib/api/schema'
import { unwrap } from '@/lib/api/unwrap'
import { useInvalidating } from '@/lib/query'
import { useStepUp } from '@/lib/stepup'
import { toolKeys as K } from './keys'

registerMessages(steps) // tool names, step events and step errors (not the Studio catalog)

type S = components['schemas']
export type McpServer = S['McpServerOut']
export type ToolCheck = S['ToolCheckOut']

export const useToolSettings = (id: string, enabled = true) =>
  useQuery({
    queryKey: K.settings(id),
    enabled,
    queryFn: async () =>
      unwrap(
        await api.GET('/api/v1/tools/{tool_id}/settings', { params: { path: { tool_id: id } } }),
      ),
  })

/** Save changed settings; a secret among them needs a recent sign-in (the server's
 *  `reauth_required` stays the backstop: asked once more, then retried). */
export function useSaveToolSettings(id: string, fields: S['FieldOut'][]) {
  const qc = useQueryClient()
  const stepUp = useStepUp()
  return useMutation({
    mutationFn: async (values: Record<string, unknown>) => {
      const put = async () =>
        unwrap(
          await api.PUT('/api/v1/tools/{tool_id}/settings', {
            params: { path: { tool_id: id } },
            body: { values },
          }),
        )
      return fields.some((f) => f.kind === 'secret' && f.key in values) ? stepUp.run(put) : put()
    },
    onSuccess: (data) => {
      qc.setQueryData(K.settings(id), data)
      void qc.invalidateQueries({ queryKey: K.status })
    },
  })
}

/** One real run of a tool, as an agent would (writes happen, caps and AI uses count). */
export const useTryTool = (id: string) =>
  useMutation({
    mutationFn: async (inputs: Record<string, string>) =>
      unwrap(
        await api.POST('/api/v1/tools/{tool_id}/try', {
          params: { path: { tool_id: id } },
          body: { inputs },
        }),
      ),
  })

export const useConnections = () =>
  useQuery({
    queryKey: K.connections,
    queryFn: async () => unwrap(await api.GET('/api/v1/connections')),
  })

/** What the linked Telegram is used for, saved at once. */
export function useSaveTelegram() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (body: S['TelegramPatch']) =>
      unwrap(await api.PATCH('/api/v1/connections/telegram', { body })),
    onSuccess: (data) => qc.setQueryData(K.connections, data),
  })
}

/** Start connecting Google: a recent sign-in, then off to Google's consent page. */
export function useConnectGoogle() {
  const stepUp = useStepUp()
  return useMutation({
    mutationFn: () =>
      stepUp.run(async () =>
        unwrap(
          await api.POST('/api/v1/connections/google/authorize', {
            body: { calendar_id: 'primary' },
          }),
        ),
      ),
    onSuccess: ({ url }) => window.location.assign(url),
  })
}

/** Finish connecting Google with what Google sent back (only from the return page). */
export function useFinishGoogle() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ code, state }: { code: string; state: string }) =>
      unwrap(await api.POST('/api/v1/connections/google/callback', { body: { code, state } })),
    onSuccess: (data) => qc.setQueryData(K.connections, data),
  })
}

export const useDisconnectGoogle = () =>
  useInvalidating(
    async () => unwrap(await api.DELETE('/api/v1/connections/google')),
    [K.connections],
  )

export const useMcpServers = () =>
  useQuery({
    queryKey: K.mcp,
    queryFn: async () => unwrap(await api.GET('/api/v1/connections/mcp-servers')),
  })

export type Service = S['ServiceOut']

export const useServices = () =>
  useQuery({
    queryKey: ['services'],
    queryFn: async () => unwrap(await api.GET('/api/v1/connections/services')),
  })

/** Start signing in with a service: a recent sign-in here, then off to its own page. */
export function useSignInService() {
  const stepUp = useStepUp()
  return useMutation({
    mutationFn: (service_id: string) =>
      stepUp.run(async () =>
        unwrap(
          await api.POST('/api/v1/connections/services/{service_id}/authorize', {
            params: { path: { service_id } },
          }),
        ),
      ),
    onSuccess: ({ url }) => window.location.assign(url),
  })
}

/** Finish it with what the service sent back (only from the return page). */
export const useFinishService = () =>
  useInvalidating(
    async (body: S['SignInAnswerIn']) =>
      unwrap(await api.POST('/api/v1/connections/services/callback', { body })),
    [K.mcp, K.checks],
  )

export function useAddMcpServer() {
  const qc = useQueryClient()
  const stepUp = useStepUp()
  return useMutation({
    mutationFn: (body: S['McpServerIn']) =>
      stepUp.run(async () => unwrap(await api.POST('/api/v1/connections/mcp-servers', { body }))),
    onSuccess: () => qc.invalidateQueries({ queryKey: K.mcp }),
  })
}

export const useRemoveMcpServer = () =>
  useInvalidating(
    async (id: string) =>
      unwrap(
        await api.DELETE('/api/v1/connections/mcp-servers/{server_id}', {
          params: { path: { server_id: id } },
        }),
      ),
    [K.mcp, K.checks],
  )

export const useApproveMcpTool = () =>
  useInvalidating(
    async (v: { server: string; name: string }) =>
      unwrap(
        await api.POST('/api/v1/connections/mcp-servers/{server_id}/tools/{name}/approve', {
          params: { path: { server_id: v.server, name: v.name } },
        }),
      ),
    [K.mcp],
  )

export const useToolChecks = () =>
  useQuery({
    queryKey: K.checks,
    queryFn: async () => unwrap(await api.GET('/api/v1/connections/checks')).items,
  })

const CHECKS_SETTLE_MS = 5000

/** Check every outside tool now (a background task); read the answers again once it had time.
 *  ponytail: one fixed re-read, poll the task's events if checks grow slower than a few seconds. */
export function useRunChecks() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async () => unwrap(await api.POST('/api/v1/connections/checks')),
    onSuccess: () =>
      setTimeout(() => {
        void qc.invalidateQueries({ queryKey: K.checks })
        void qc.invalidateQueries({ queryKey: K.status })
      }, CHECKS_SETTLE_MS),
  })
}

/** Which of their own keys the person saved (never a value). */
export const useOwnKeys = () =>
  useQuery({
    queryKey: K.ownKeys,
    queryFn: async () => unwrap(await api.GET('/api/v1/connections/keys')).saved,
  })

/** Save keys typed in the app (sealed on the server, needs a recent sign-in); an empty value forgets one. */
export function useSaveOwnKeys() {
  const qc = useQueryClient()
  const stepUp = useStepUp()
  return useMutation({
    mutationFn: async (values: Record<string, string>) =>
      stepUp.run(async () =>
        unwrap(await api.PUT('/api/v1/connections/keys', { body: { values } })),
      ),
    onSuccess: () =>
      [K.ownKeys, K.status, K.connections].forEach((queryKey) =>
        qc.invalidateQueries({ queryKey }),
      ),
  })
}
