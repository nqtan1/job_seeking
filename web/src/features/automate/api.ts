import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { registerMessages } from '@/i18n'
import { helpers } from '@/i18n/messages/helpers'
import { steps } from '@/i18n/messages/steps'
import { api } from '@/lib/api/client'
import type { components } from '@/lib/api/schema'
import { unwrap } from '@/lib/api/unwrap'
import { useInvalidating } from '@/lib/query'
import type { Tool } from '@/lib/tools'
import { automateKeys as K } from './keys'
import type { Graph } from './lib'

// Tool names (steps) and the step fields' labels and issue texts (the Studio catalog).
registerMessages(steps, helpers)

type S = components['schemas']
export type FlowDetail = S['FlowDetail']

export const useFlows = () =>
  useQuery({ queryKey: K.flows, queryFn: async () => unwrap(await api.GET('/api/v1/flows')) })

export type FlowItem = NonNullable<ReturnType<typeof useFlows>['data']>[number]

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

/** Archive: it leaves the list; its past runs stay. */
export const useArchiveFlow = (id: string) =>
  useInvalidating(
    async () =>
      void unwrap(
        await api.DELETE('/api/v1/flows/{flow_id}', { params: { path: { flow_id: id } } }),
      ),
    [K.flows, ['today']],
  )

export const useStartRun = (flowId: string) => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (inputs: Record<string, string>) =>
      unwrap(
        await api.POST('/api/v1/flows/{flow_id}/runs', {
          params: { path: { flow_id: flowId } },
          body: { inputs },
        }),
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['helper-flows', flowId, 'runs'] }),
  })
}

export const toolMap = (list: Tool[] | undefined) => new Map((list ?? []).map((x) => [x.id, x]))
