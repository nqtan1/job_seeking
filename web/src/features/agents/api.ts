import { useRef } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api/client'
import type { components } from '@/lib/api/schema'
import { unwrap } from '@/lib/api/unwrap'
import { useInvalidating } from '@/lib/query'
import { useStepUp } from '@/lib/stepup'
import { agentKeys as K } from './keys'

type S = components['schemas']
export type AgentItem = S['AgentListItem']
export type AgentDetail = S['AgentDetail']
export type Spec = S['VersionSpec']
export type Permission = S['PermissionOut']
export type Skill = S['SkillOut']

export const useAgents = () =>
  useQuery({ queryKey: K.agents, queryFn: async () => unwrap(await api.GET('/api/v1/agents')) })

export const useAgent = (id: string) =>
  useQuery({
    queryKey: K.agent(id),
    queryFn: async () =>
      unwrap(await api.GET('/api/v1/agents/{agent_id}', { params: { path: { agent_id: id } } })),
  })

/** A new agent: a blank setup the Setup tab then edits. */
export const useCreateAgent = () =>
  useInvalidating(
    async (body: S['AgentCreate']) => unwrap(await api.POST('/api/v1/agents', { body })),
    [K.agents],
  )

/** Setup saved as a new version on top of the one the editor started from (a stale one gets 409). */
/** One save at a time (a double click shares the request in flight), and `based_on` follows the
 *  version just saved, so a later save is not stale while the agent is refetched. */
export function useSaveSetup(a: AgentDetail) {
  const version = useRef(a.current_version)
  const flight = useRef<Promise<S['AgentVersionOut']> | null>(null)
  const post = async (spec: Spec) => {
    const v = unwrap(
      await api.POST('/api/v1/agents/{agent_id}/versions', {
        params: { path: { agent_id: a.id } },
        body: { based_on: Math.max(version.current, a.current_version), spec, note: '' },
      }),
    )
    version.current = v.version
    return v
  }
  return useInvalidating(
    (spec: Spec) => {
      flight.current ??= post(spec).finally(() => (flight.current = null))
      return flight.current
    },
    [K.agents],
  )
}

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

export const usePatchName = (id: string) =>
  useInvalidating(
    async (name: string) =>
      unwrap(
        await api.PATCH('/api/v1/agents/{agent_id}', {
          params: { path: { agent_id: id } },
          body: { name },
        }),
      ),
    [K.agents],
  )

export const usePatchReviewer = (id: string) =>
  useInvalidating(
    async (reviewer_id: string | null) =>
      unwrap(
        await api.PATCH('/api/v1/agents/{agent_id}', {
          params: { path: { agent_id: id } },
          body: { reviewer_id },
        }),
      ),
    [K.agents],
  )

/** Level 4 needs a recent sign-in: asked first, and once more if the server still refuses. */
export function useSetLevel(id: string) {
  const stepUp = useStepUp()
  return useInvalidating(
    async (level: number) => {
      const put = async () =>
        unwrap(
          await api.PUT('/api/v1/agents/{agent_id}/level', {
            params: { path: { agent_id: id } },
            body: { level },
          }),
        )
      return level === 4 ? stepUp.run(put) : put()
    },
    [K.agents],
  )
}

/** Archive: it leaves the list; flows that pin it and its past runs stay. */
export const useArchiveAgent = (id: string) =>
  useInvalidating(
    async () =>
      void unwrap(
        await api.DELETE('/api/v1/agents/{agent_id}', { params: { path: { agent_id: id } } }),
      ),
    [K.agents, ['helper-flows'], ['today']],
  )

export const usePause = () =>
  useQuery({
    queryKey: K.pause,
    queryFn: async () => unwrap(await api.GET('/api/v1/agents/pause-all')),
  })

/** Pause (anyone in the workspace) or resume (owner, recent sign-in); the API says who may. */
export function useTogglePause() {
  const qc = useQueryClient()
  const stepUp = useStepUp()
  return useMutation({
    mutationFn: async (pause: boolean) =>
      pause
        ? unwrap(await api.POST('/api/v1/agents/pause-all'))
        : stepUp.run(async () => unwrap(await api.POST('/api/v1/agents/resume-all'))),
    onSuccess: (data) => qc.setQueryData(K.pause, data),
  })
}

export const usePermissions = () =>
  useQuery({
    queryKey: K.permissions,
    queryFn: async () => unwrap(await api.GET('/api/v1/permissions')).items,
  })

export function useAddPermission() {
  const stepUp = useStepUp()
  return useInvalidating(
    (body: S['PermissionIn']) =>
      stepUp.run(async () => unwrap(await api.POST('/api/v1/permissions', { body }))),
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

/** Every skill of the org (at most 30); each screen filters its own. */
export const useSkills = () =>
  useQuery({
    queryKey: K.skills,
    queryFn: async () => unwrap(await api.GET('/api/v1/skills')).items,
  })

export const useCreateSkill = () =>
  useInvalidating(
    async (body: S['SkillCreate']) => unwrap(await api.POST('/api/v1/skills', { body })),
    [K.skills],
  )

/** New text goes with `based_on` (the version the editor opened); a name or on/off change does not. */
export const usePatchSkill = () =>
  useInvalidating(
    async ({ id, ...body }: S['SkillPatch'] & { id: string }) =>
      unwrap(
        await api.PATCH('/api/v1/skills/{skill_id}', { params: { path: { skill_id: id } }, body }),
      ),
    [K.skills],
  )

export const useDeleteSkill = () =>
  useInvalidating(
    async (id: string) =>
      void unwrap(
        await api.DELETE('/api/v1/skills/{skill_id}', { params: { path: { skill_id: id } } }),
      ),
    [K.skills],
  )
