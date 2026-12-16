import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useMe } from '@/features/settings/api'
import { type Key, catalogs, registerMessages, type useT } from '@/i18n'
import { steps } from '@/i18n/messages/steps'
import { api } from '@/lib/api/client'
import type { components } from '@/lib/api/schema'
import { unwrap } from '@/lib/api/unwrap'
import { useInvalidating } from '@/lib/query'
import { ensureRecentAuth } from '@/lib/stepup'
import { toolKeys as K } from './keys'

registerMessages(steps) // tool names, step events and step errors (not the Studio catalog)

type S = components['schemas']
export type Tool = S['ToolOut']
export type McpServer = S['McpServerOut']
export type ToolCheck = S['ToolCheckOut']

/** The tools of the packs that are on. The endpoint lives with helpers: off means it does not exist. */
export function useTools() {
  const on = !!useMe().data?.helpers_enabled
  return useQuery({
    queryKey: K.tools,
    enabled: on,
    staleTime: Infinity, // code, not data: it changes with a deploy
    queryFn: async () => unwrap(await api.GET('/api/v1/tools')),
  })
}

/** A tool's text, or its id when a new pack ships without one yet. */
export const toolText = (
  t: ReturnType<typeof useT>,
  id: string,
  part: 'name' | 'short' | 'about',
) => {
  const key = `helpers.tool.${id}.${part}`
  return key in catalogs.en ? t(key as Key) : part === 'name' ? id : ''
}

/** Settings, connections and MCP writes need a recent sign-in: ask first, the server's
 *  `reauth_required` stays the backstop. */
async function stepUp(qc: QueryClient) {
  const me = qc.getQueryData<S['MeResponse']>(['me'])
  if (!(await ensureRecentAuth(me?.session.stepup_max_age_seconds ?? 300)))
    throw { code: 'reauth_required' }
}

export const useToolsStatus = () =>
  useQuery({
    queryKey: K.status,
    staleTime: Infinity,
    queryFn: async () => unwrap(await api.GET('/api/v1/tools/status')),
  })

export const useToolSettings = (id: string, enabled = true) =>
  useQuery({
    queryKey: K.settings(id),
    enabled,
    queryFn: async () =>
      unwrap(
        await api.GET('/api/v1/tools/{tool_id}/settings', { params: { path: { tool_id: id } } }),
      ),
  })

/** Save changed settings; a secret among them needs a recent sign-in. */
export function useSaveToolSettings(id: string, fields: S['FieldOut'][]) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (values: Record<string, unknown>) => {
      if (fields.some((f) => f.kind === 'secret' && f.key in values)) await stepUp(qc)
      return unwrap(
        await api.PUT('/api/v1/tools/{tool_id}/settings', {
          params: { path: { tool_id: id } },
          body: { values },
        }),
      )
    },
    onSuccess: (data) => {
      qc.setQueryData(K.settings(id), data)
      void qc.invalidateQueries({ queryKey: K.status })
    },
  })
}

export const useConnections = () =>
  useQuery({
    queryKey: K.connections,
    queryFn: async () => unwrap(await api.GET('/api/v1/connections')),
  })

/** Start connecting Google: a recent sign-in, then off to Google's consent page. */
export function useConnectGoogle() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async () => {
      await stepUp(qc)
      return unwrap(
        await api.POST('/api/v1/connections/google/authorize', {
          body: { calendar_id: 'primary' },
        }),
      )
    },
    onSuccess: ({ url }) => window.location.assign(url),
  })
}

/** Finish connecting Google with what Google sent back (only from the return page). */
export function useFinishGoogle() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (answer: { code: string; state: string }) =>
      unwrap(await api.POST('/api/v1/connections/google/callback', { body: answer })),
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

export function useAddMcpServer() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (body: S['McpServerIn']) => {
      await stepUp(qc)
      return unwrap(await api.POST('/api/v1/connections/mcp-servers', { body }))
    },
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
