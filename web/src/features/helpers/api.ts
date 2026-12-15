import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { api } from '@/lib/api/client'
import type { components } from '@/lib/api/schema'
import { unwrap } from '@/lib/api/unwrap'
import { useInvalidating } from '@/lib/query'
import { useTools } from '@/features/tools/api'
import { type Graph, type Specs, type VersionSpec, setTools } from './graph'

type S = components['schemas']
export type Agent = S['AgentOut']
export type AgentDetail = S['AgentDetail']
export type Flow = S['FlowOut']
export type FlowDetail = S['FlowDetail']
export type Run = S['RunOut']
export type RunSummary = S['RunSummary']
export type Step = S['StepOut']
export type RunListItem = S['RunListItem']
export type Schedule = S['ScheduleOut']
export type ScheduleIn = S['ScheduleIn']
export type Handoff = S['HandoffOut']
export type Avatar = S['Avatar']

const AGENTS = ['helpers']
const FLOWS = ['helper-flows']
const RUNS = ['helper-runs']
const SCHEDULES = ['helper-schedules']

export const useAgents = () =>
  useQuery({ queryKey: AGENTS, queryFn: async () => unwrap(await api.GET('/api/v1/agents')) })

export const useAgent = (id: string | undefined) =>
  useQuery({
    queryKey: [...AGENTS, id],
    enabled: !!id,
    queryFn: async () =>
      unwrap(await api.GET('/api/v1/agents/{agent_id}', { params: { path: { agent_id: id! } } })),
  })

/** The helper with its current version id: what a flow step pins when it is added. */
export function useFetchAgent() {
  const qc = useQueryClient()
  return (id: string) =>
    qc.fetchQuery({
      queryKey: [...AGENTS, id],
      staleTime: 0,
      queryFn: async () =>
        unwrap(await api.GET('/api/v1/agents/{agent_id}', { params: { path: { agent_id: id } } })),
    })
}

export const useAgentVersions = (id: string | undefined) =>
  useQuery({
    queryKey: [...AGENTS, id, 'versions'],
    enabled: !!id,
    queryFn: async () =>
      unwrap(
        await api.GET('/api/v1/agents/{agent_id}/versions', {
          params: { path: { agent_id: id! } },
        }),
      ),
  })

export const useCreateAgent = () =>
  useInvalidating(
    async (body: S['AgentCreate']) => unwrap(await api.POST('/api/v1/agents', { body })),
    [AGENTS],
  )

export const usePatchAgent = () =>
  useInvalidating(
    async (v: { id: string; body: S['AgentPatch'] }) =>
      unwrap(
        await api.PATCH('/api/v1/agents/{agent_id}', {
          params: { path: { agent_id: v.id } },
          body: v.body,
        }),
      ),
    [AGENTS],
  )

export const useArchiveAgent = () =>
  useInvalidating(
    async (id: string) =>
      void unwrap(
        await api.DELETE('/api/v1/agents/{agent_id}', { params: { path: { agent_id: id } } }),
      ),
    [AGENTS, FLOWS],
  )

/** Saves a new immutable version. `basedOn` is the version the editor started from: a stale
 *  editor gets a 409 instead of overwriting someone else's save. */
export const useAddVersion = () =>
  useInvalidating(
    async (v: { id: string; basedOn: number; spec: VersionSpec; note?: string }) =>
      unwrap(
        await api.POST('/api/v1/agents/{agent_id}/versions', {
          params: { path: { agent_id: v.id } },
          body: { based_on: v.basedOn, spec: v.spec, note: v.note ?? '' },
        }),
      ),
    [AGENTS],
  )

export const useTrial = () =>
  useMutation({
    mutationFn: async (v: {
      id: string
      spec: VersionSpec
      inputs: Record<string, string>
      jobId?: string | null
    }) =>
      unwrap(
        await api.POST('/api/v1/agents/{agent_id}/trial', {
          params: { path: { agent_id: v.id } },
          body: { spec: v.spec, inputs: v.inputs, job_id: v.jobId ?? null },
        }),
      ),
  })

// tools (ADR 0043)
/** Is the tools service alive? Asked when the Tools page opens or on "Check again", never on a
 *  timer: an idle service must be allowed to scale to zero. */
export const useToolsStatus = () =>
  useQuery({
    queryKey: ['tools-status'],
    staleTime: Infinity,
    queryFn: async () => unwrap(await api.GET('/api/v1/tools/status')),
  })

/** One real run of a tool, as an agent would make it. */
export const useTryTool = () =>
  useMutation({
    mutationFn: async (v: { id: string; inputs: Record<string, string>; jobId: string | null }) =>
      unwrap(
        await api.POST('/api/v1/tools/{tool_id}/try', {
          params: { path: { tool_id: v.id } },
          body: { inputs: v.inputs, job_id: v.jobId },
        }),
      ),
  })

// flows

export const useFlows = () =>
  useQuery({ queryKey: FLOWS, queryFn: async () => unwrap(await api.GET('/api/v1/flows')) })

export const useFlow = (id: string | undefined) =>
  useQuery({
    queryKey: [...FLOWS, id],
    enabled: !!id,
    queryFn: async () =>
      unwrap(await api.GET('/api/v1/flows/{flow_id}', { params: { path: { flow_id: id! } } })),
  })

export const useFlowVersions = (id: string | undefined) =>
  useQuery({
    queryKey: [...FLOWS, id, 'versions'],
    enabled: !!id,
    staleTime: 60_000,
    queryFn: async () =>
      unwrap(
        await api.GET('/api/v1/flows/{flow_id}/versions', { params: { path: { flow_id: id! } } }),
      ),
  })

/** The flow as the server has it now (a stale save is retried on top of this, never on a guess). */
export function useFetchFlow() {
  const qc = useQueryClient()
  return (id: string) =>
    qc.fetchQuery({
      queryKey: [...FLOWS, id],
      staleTime: 0,
      queryFn: async () =>
        unwrap(await api.GET('/api/v1/flows/{flow_id}', { params: { path: { flow_id: id } } })),
    })
}

export const useCreateFlow = () =>
  useInvalidating(
    async (body: S['FlowCreate']) => unwrap(await api.POST('/api/v1/flows', { body })),
    [FLOWS],
  )

export const useInstallJobHunter = () =>
  useInvalidating(
    async () => unwrap(await api.POST('/api/v1/flows/starters/job-hunter')),
    [FLOWS, AGENTS],
  )

/** "Build it" (ADR 0048): one AI call turns a sentence into a draft flow; never runs by itself. */
export const useDraftFlow = () =>
  useInvalidating(
    async (text: string) => unwrap(await api.POST('/api/v1/flows/draft', { body: { text } })),
    [FLOWS, AGENTS],
  )

export const useAddFlowVersion = () =>
  useInvalidating(
    async (v: { id: string; basedOn: number; graph: Graph; note?: string }) =>
      unwrap(
        await api.POST('/api/v1/flows/{flow_id}/versions', {
          params: { path: { flow_id: v.id } },
          body: { based_on: v.basedOn, graph: v.graph, note: v.note ?? '' },
        }),
      ),
    [FLOWS],
  )

export const usePatchFlow = () =>
  useInvalidating(
    async (v: { id: string; body: S['FlowPatch'] }) =>
      unwrap(
        await api.PATCH('/api/v1/flows/{flow_id}', {
          params: { path: { flow_id: v.id } },
          body: v.body,
        }),
      ),
    [FLOWS],
  )

export const useArchiveFlow = () =>
  useInvalidating(
    async (id: string) =>
      void unwrap(
        await api.DELETE('/api/v1/flows/{flow_id}', { params: { path: { flow_id: id } } }),
      ),
    [FLOWS],
  )

/** Server-side check of a draft graph (the validation panel). The server is the only judge. */
export const useValidate = () =>
  useMutation({
    mutationFn: async (graph: Graph) =>
      unwrap(await api.POST('/api/v1/flows/validate', { body: { graph } })),
  })

export const usePreview = () =>
  useMutation({
    mutationFn: async (v: { map: S['MapEntry'][]; outputs: Record<string, unknown> }) =>
      unwrap(await api.POST('/api/v1/flows/preview-handoff', { body: v })),
  })

export const useFlowRuns = (id: string | undefined) =>
  useQuery({
    queryKey: [...FLOWS, id, 'runs'],
    enabled: !!id,
    queryFn: async () =>
      unwrap(await api.GET('/api/v1/flows/{flow_id}/runs', { params: { path: { flow_id: id! } } })),
  })

export const useStartRun = () =>
  useInvalidating(
    async (v: { id: string; inputs: Record<string, string>; jobId?: string | null; key: string }) =>
      unwrap(
        await api.POST('/api/v1/flows/{flow_id}/runs', {
          params: { path: { flow_id: v.id }, header: { 'idempotency-key': v.key } },
          body: { inputs: v.inputs, job_id: v.jobId ?? null },
        }),
      ),
    [FLOWS],
  )

/** A run that has not ended yet (the pages keep following it). */
export const isLive = (status: RunSummary['status']) =>
  status === 'queued' || status === 'running' || status === 'waiting'

/** A run as the screen shows it. The worker commits the last step, then ends the run in a second
 *  transaction: a poll in between says "running" with every step done (the Live view header said
 *  Running under all-Done steps). Show that run as done; polling reads the raw state, so it goes on
 *  until the server's own "done" (with its result and end time) arrives. */
export const settled = (run: Run): Run =>
  run.status === 'running' &&
  run.steps.length > 0 &&
  run.steps.every((s) => s.status === 'done' || s.status === 'skipped')
    ? { ...run, status: 'done' }
    : run

/** The run page follows a live run, then stops. */
export const useRun = (id: string | undefined) =>
  useQuery({
    queryKey: ['helper-run', id],
    enabled: !!id,
    queryFn: async () =>
      unwrap(await api.GET('/api/v1/flow-runs/{run_id}', { params: { path: { run_id: id! } } })),
    select: settled,
    // While a run is live, look every 1.5 s; once it has ended, stop.
    refetchInterval: (q) => {
      const status = q.state.data?.status
      if (!status || !isLive(status)) return false
      return status === 'waiting' ? 30_000 : 1_500
    },
  })

export const useResumeRun = () =>
  useInvalidating(
    async (id: string) =>
      unwrap(
        await api.POST('/api/v1/flow-runs/{run_id}/resume', { params: { path: { run_id: id } } }),
      ),
    [['helper-run'], FLOWS, RUNS],
  )

/** Approve or reject what a run is waiting on (ADR 0052). Refreshes on any outcome: a 409 means
 *  it was already decided or changed, so what the server has now is shown. */
export function useReviewRun() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (v: { runId: string; body: S['ReviewIn'] }) =>
      unwrap(
        await api.POST('/api/v1/flow-runs/{run_id}/review', {
          params: { path: { run_id: v.runId } },
          body: v.body,
        }),
      ),
    onSettled: () =>
      Promise.all(
        [['helper-run'], FLOWS, RUNS, ['results']].map((queryKey) =>
          qc.invalidateQueries({ queryKey }),
        ),
      ),
  })
}

export const useCancelRun = () =>
  useInvalidating(
    async (id: string) =>
      unwrap(
        await api.POST('/api/v1/flow-runs/{run_id}/cancel', { params: { path: { run_id: id } } }),
      ),
    [['helper-run'], FLOWS, RUNS],
  )

/** The tool table the graph rules read (`toolOf`): pages that draw a graph wait for it. */
export function useToolTable() {
  const tools = useTools()
  if (tools.data) setTools(tools.data)
  return tools
}

/** The specs of the helper versions a graph pins, for port names (inputs/outputs of a step).
 *  `ready` is false while a newly added helper's spec is still loading: linking waits for it. */
export function useSpecs(graph: Graph | undefined): { specs: Specs; ready: boolean } {
  const pinned = new Map<string, Set<string>>() // helper id -> the version ids the graph pins
  for (const n of graph?.nodes ?? []) {
    if (n.type === 'agent')
      pinned.set(n.agent_id, (pinned.get(n.agent_id) ?? new Set()).add(n.agent_version_id))
  }
  const agents = [...pinned.keys()].sort()
  const versionIds = [...pinned.values()].flatMap((v) => [...v]).sort()
  const qc = useQueryClient()
  const results = useQuery({
    // the pinned versions are part of the key: a new version of a helper must refetch its specs
    queryKey: ['helper-specs', agents.join(','), versionIds.join(',')],
    enabled: agents.length > 0,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const map = new Map<string, VersionSpec>()
      const load = (id: string, staleTime: number) =>
        qc.fetchQuery({
          queryKey: [...AGENTS, id, 'versions'],
          staleTime,
          queryFn: async () =>
            unwrap(
              await api.GET('/api/v1/agents/{agent_id}/versions', {
                params: { path: { agent_id: id } },
              }),
            ),
        })
      for (const id of agents) {
        let versions = await load(id, 60_000)
        // a cached list from before the newest version was saved lacks it: ask again
        if ([...(pinned.get(id) ?? [])].some((v) => !versions.some((x) => x.id === v))) {
          versions = await load(id, 0)
        }
        for (const v of versions) map.set(v.id, v.spec)
      }
      return map
    },
  })
  const specs: Specs = results.data ?? new Map()
  const ready = (graph?.nodes ?? []).every(
    (n) => n.type !== 'agent' || specs.has(n.agent_version_id),
  )
  return { specs, ready }
}

/** A stale save: the server answered 409 (problem+json carries both `status` and `code`). */
export const isConflict = (e: unknown) => {
  const p = e as { status?: number; code?: string } | undefined
  return p?.status === 409 || p?.code === 'conflict'
}

const PAGE = 30

/** Every run of the account, newest first, filtered; "load more" pages by the last id. Refreshed
 *  every 10 s while one of the visible runs is still live. */
export const useAllRuns = (filter: { status?: RunSummary['status']; flowId?: string }) =>
  useInfiniteQuery({
    queryKey: [...RUNS, filter],
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) =>
      unwrap(
        await api.GET('/api/v1/flow-runs', {
          params: {
            query: {
              status: filter.status,
              flow_id: filter.flowId,
              before_id: pageParam,
              limit: PAGE,
            },
          },
        }),
      ),
    getNextPageParam: (last) => (last.length === PAGE ? last[last.length - 1].id : undefined),
    refetchInterval: (q) =>
      q.state.data?.pages.some((p) => p.some((r) => isLive(r.status))) ? 10_000 : false,
  })

/** "Run again": a new run with the same inputs; the caller opens it. */
export const useRerun = () =>
  useInvalidating(
    async (id: string) =>
      unwrap(
        await api.POST('/api/v1/flow-runs/{run_id}/rerun', { params: { path: { run_id: id } } }),
      ),
    [FLOWS, RUNS],
  )

export const useSchedules = (flowId: string | undefined) =>
  useQuery({
    queryKey: [...SCHEDULES, flowId],
    enabled: !!flowId,
    queryFn: async () =>
      unwrap(
        await api.GET('/api/v1/flows/{flow_id}/schedules', {
          params: { path: { flow_id: flowId! } },
        }),
      ),
  })

export const useCreateSchedule = () =>
  useInvalidating(
    async (v: { flowId: string; body: ScheduleIn }) =>
      unwrap(
        await api.POST('/api/v1/flows/{flow_id}/schedules', {
          params: { path: { flow_id: v.flowId } },
          body: v.body,
        }),
      ),
    [SCHEDULES],
  )

export const useSetScheduleEnabled = () =>
  useInvalidating(
    async (v: { id: string; enabled: boolean }) =>
      unwrap(
        await api.PATCH('/api/v1/schedules/{schedule_id}', {
          params: { path: { schedule_id: v.id } },
          body: { enabled: v.enabled },
        }),
      ),
    [SCHEDULES],
  )

export const useDeleteSchedule = () =>
  useInvalidating(
    async (id: string) =>
      void unwrap(
        await api.DELETE('/api/v1/schedules/{schedule_id}', {
          params: { path: { schedule_id: id } },
        }),
      ),
    [SCHEDULES],
  )

// ---- contacts: who an automation may email ----

export type Contact = components['schemas']['RecipientOut']

const CONNECTIONS = ['connections']

export const useConnections = () =>
  useQuery({
    queryKey: CONNECTIONS,
    queryFn: async () => unwrap(await api.GET('/api/v1/connections')),
  })

export const useStartTelegramLink = () =>
  useInvalidating(
    async () => unwrap(await api.POST('/api/v1/connections/telegram/link')),
    [CONNECTIONS],
  )

/** Asks the server to look for the code the person just sent the bot. */
export const useCheckTelegram = () => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async () => unwrap(await api.POST('/api/v1/connections/telegram/check')),
    onSuccess: (data) => qc.setQueryData(CONNECTIONS, data),
  })
}

export const useDisconnectTelegram = () =>
  useInvalidating(
    async () => unwrap(await api.DELETE('/api/v1/connections/telegram')),
    [CONNECTIONS],
  )

const CONTACTS = ['email-recipients']

export const useContacts = () =>
  useQuery({
    queryKey: CONTACTS,
    queryFn: async () => unwrap(await api.GET('/api/v1/email-recipients')),
  })

export const useAddContact = () =>
  useInvalidating(
    async (email: string) =>
      unwrap(await api.POST('/api/v1/email-recipients', { body: { email } })),
    [CONTACTS],
  )

export const useRemoveContact = () =>
  useInvalidating(
    async (id: string) =>
      unwrap(
        await api.DELETE('/api/v1/email-recipients/{recipient_id}', {
          params: { path: { recipient_id: id } },
        }),
      ),
    [CONTACTS],
  )
