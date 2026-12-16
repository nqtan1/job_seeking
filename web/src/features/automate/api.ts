import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMe } from '@/features/settings/api'
import { type Key, catalogs, registerMessages, type useT } from '@/i18n'
import { helpers } from '@/i18n/messages/helpers'
import { steps } from '@/i18n/messages/steps'
import { api } from '@/lib/api/client'
import type { components } from '@/lib/api/schema'
import { unwrap } from '@/lib/api/unwrap'
import { automateKeys as K } from './keys'
import type { Graph, Tool } from './lib'

// Tool names (steps) and the step fields' labels and issue texts (the Studio catalog).
registerMessages(steps, helpers)

type S = components['schemas']
export type FlowDetail = S['FlowDetail']

/** The tools of the packs that are on (the list steps are added from, with their `settings`). */
export const useTools = () => {
  const on = !!useMe().data?.helpers_enabled
  return useQuery({
    queryKey: K.tools,
    enabled: on,
    staleTime: Infinity, // code, not data: it changes with a deploy
    queryFn: async () => unwrap(await api.GET('/api/v1/tools')),
  })
}

export const useFlows = () =>
  useQuery({ queryKey: K.flows, queryFn: async () => unwrap(await api.GET('/api/v1/flows')) })

export const useFlow = (id: string) =>
  useQuery({
    queryKey: K.flow(id),
    enabled: !!id,
    queryFn: async () =>
      unwrap(await api.GET('/api/v1/flows/{flow_id}', { params: { path: { flow_id: id } } })),
  })

/** Save the list as a new version: 409 when someone saved first, 422 with
 *  `errors: [{node_id, field, code}]` for a step setting that is not valid. */
export function useSaveFlow(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (v: { based_on: number; graph: Graph }) =>
      unwrap(
        await api.PUT('/api/v1/flows/{flow_id}', {
          params: { path: { flow_id: id } },
          body: { ...v, note: '' },
        }),
      ),
    onSuccess: (flow) => {
      qc.setQueryData(K.flow(id), flow)
      void qc.invalidateQueries({ queryKey: K.flows, exact: true })
    },
  })
}

export function useCreateFlow() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (body: { name: string; graph: Graph }) =>
      unwrap(await api.POST('/api/v1/flows', { body: { ...body, description: '', note: '' } })),
    onSuccess: (flow) => {
      qc.setQueryData(K.flow(flow.id), flow)
      void qc.invalidateQueries({ queryKey: K.flows, exact: true })
    },
  })
}

export const useStartRun = (flowId: string) =>
  useMutation({
    mutationFn: async (inputs: Record<string, string>) =>
      unwrap(
        await api.POST('/api/v1/flows/{flow_id}/runs', {
          params: { path: { flow_id: flowId } },
          body: { inputs },
        }),
      ),
  })

/** The run as stored, read when a step starts waiting for a review (what to approve). */
export const useRun = (id: string, at: string) =>
  useQuery({
    queryKey: K.run(id, at),
    enabled: !!id && !!at,
    queryFn: async () =>
      unwrap(await api.GET('/api/v1/flow-runs/{run_id}', { params: { path: { run_id: id } } })),
  })

export const useReview = (runId: string) =>
  useMutation({
    mutationFn: async (body: S['ReviewIn']) =>
      unwrap(
        await api.POST('/api/v1/flow-runs/{run_id}/review', {
          params: { path: { run_id: runId } },
          body,
        }),
      ),
  })

/** A tool's name, or its id when a new pack ships without one yet. */
export const toolName = (t: ReturnType<typeof useT>, id: string) => {
  const key = `helpers.tool.${id}.name`
  return key in catalogs.en ? t(key as Key) : id
}

/** A save problem in the interface language (the server's message is English). */
export const issueText = (t: ReturnType<typeof useT>, code: string) => {
  const key = `helpers.issue.${code}`
  return t((key in catalogs.en ? key : 'helpers.issue.generic') as Key)
}

export const toolMap = (list: Tool[] | undefined) => new Map((list ?? []).map((x) => [x.id, x]))
