import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMe } from '@/features/settings/api'
import { api } from '@/lib/api/client'
import type { components } from '@/lib/api/schema'
import { unwrap } from '@/lib/api/unwrap'
import { useInvalidating } from '@/lib/query'
import { withStepUp } from '@/lib/stepup'
import { agentKeys as K } from './keys'

type S = components['schemas']
export type AgentItem = S['AgentListItem']
export type AgentDetail = S['AgentDetail']
export type Spec = S['VersionSpec']
export type Tool = S['ToolOut']
export type Permission = S['PermissionOut']

/** The step-up limit /me announces (seconds since sign-in). */
const useMaxAge = () => useMe().data?.session?.stepup_max_age_seconds ?? 300

export const useAgents = () =>
  useQuery({ queryKey: K.agents, queryFn: async () => unwrap(await api.GET('/api/v1/agents')) })

export const useAgent = (id: string) =>
  useQuery({
    queryKey: K.agent(id),
    queryFn: async () =>
      unwrap(await api.GET('/api/v1/agents/{agent_id}', { params: { path: { agent_id: id } } })),
  })

/** The registry tools (code, not data: they change with a deploy). */
export const useTools = () =>
  useQuery({
    queryKey: K.tools,
    staleTime: Infinity,
    queryFn: async () => unwrap(await api.GET('/api/v1/tools')),
  })

/** Setup saved as a new version on top of the one the editor started from (a stale one gets 409). */
export const useSaveSetup = (a: AgentDetail) =>
  useInvalidating(
    async (spec: Spec) =>
      unwrap(
        await api.POST('/api/v1/agents/{agent_id}/versions', {
          params: { path: { agent_id: a.id } },
          body: { based_on: a.current_version, spec, note: '' },
        }),
      ),
    [K.agents],
  )

export const usePatchLook = (id: string) =>
  useInvalidating(
    async (avatar: S['Avatar']) =>
      unwrap(
        await api.PATCH('/api/v1/agents/{agent_id}', {
          params: { path: { agent_id: id } },
          body: { avatar },
        }),
      ),
    [K.agents],
  )

/** Level 4 needs a recent sign-in: asked first, and once more if the server still refuses. */
export function useSetLevel(id: string) {
  const maxAge = useMaxAge()
  return useInvalidating(
    async (level: number) => {
      const put = async () =>
        unwrap(
          await api.PUT('/api/v1/agents/{agent_id}/level', {
            params: { path: { agent_id: id } },
            body: { level },
          }),
        )
      return level === 4 ? withStepUp(maxAge, put) : put()
    },
    [K.agents],
  )
}

export const usePause = () =>
  useQuery({
    queryKey: K.pause,
    queryFn: async () => unwrap(await api.GET('/api/v1/agents/pause-all')),
  })

/** Pause (anyone in the workspace) or resume (owner, recent sign-in); the API says who may. */
export function useTogglePause() {
  const qc = useQueryClient()
  const maxAge = useMaxAge()
  return useMutation({
    mutationFn: async (pause: boolean) =>
      pause
        ? unwrap(await api.POST('/api/v1/agents/pause-all'))
        : withStepUp(maxAge, async () => unwrap(await api.POST('/api/v1/agents/resume-all'))),
    onSuccess: (data) => qc.setQueryData(K.pause, data),
  })
}

export const usePermissions = () =>
  useQuery({
    queryKey: K.permissions,
    queryFn: async () => unwrap(await api.GET('/api/v1/permissions')).items,
  })

export function useAddPermission() {
  const maxAge = useMaxAge()
  return useInvalidating(
    (body: S['PermissionIn']) =>
      withStepUp(maxAge, async () => unwrap(await api.POST('/api/v1/permissions', { body }))),
    [K.permissions],
  )
}

export const useRevokePermission = () =>
  useInvalidating(
    async (id: string) =>
      void unwrap(
        await api.DELETE('/api/v1/permissions/{permission_id}', {
          params: { path: { permission_id: id } },
        }),
      ),
    [K.permissions],
  )
