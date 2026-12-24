import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useAgent, useFlow } from '@/features/helpers/api'
import { type ScopeItem, useScopeNames } from '@/features/library/api'
import { api } from '@/lib/api/client'
import { unwrap } from '@/lib/api/unwrap'
import { useConversation, useSetFocus } from './api'

type Conversation = NonNullable<ReturnType<typeof useConversation>['data']>

/** The job a chat is focused on: kept on the chat once it exists, until then sent with it. */
export function useJobFocus(id: string | undefined, first: string | null = null) {
  const chat = useConversation(id).data
  const save = useSetFocus(id)
  const [draft, setDraft] = useState(first)
  return {
    draft,
    focus: {
      jobId: id ? (chat?.job_id ?? null) : draft,
      focus: id ? chat?.focus : undefined,
      disabled: save.isPending,
      onChange: (job: string | null) => (id ? save.mutate(job) : setDraft(job)),
    },
  }
}

/** Where a chat searches the library (ADR 0081): kept on the chat once it exists, until then sent
 *  with it. A new chat starts at `first` (the Library's "Ask"), else where its flow searches. */
export function useChatScope(
  id: string | undefined,
  about: { agentId?: string | null; flowId?: string | null; first?: string[] } = {},
) {
  const qc = useQueryClient()
  const key = ['conversation', id]
  const chat = useConversation(id).data
  const [draft, setDraft] = useState<ScopeItem[]>()
  const agent = useAgent(about.agentId ?? undefined).data
  const flow = useFlow(id ? undefined : (about.flowId ?? undefined)).data
  const first = id ? undefined : about.first
  const { items } = useScopeNames(first ?? flow?.graph.scope ?? [])
  const save = useMutation({
    mutationFn: async (scope: ScopeItem[]) =>
      unwrap(
        await api.PATCH('/api/v1/coach/conversations/{conversation_id}', {
          params: { path: { conversation_id: id! } },
          body: { scope: scope.map((s) => s.id) },
        }),
      ),
    onMutate: async (scope) => {
      await qc.cancelQueries({ queryKey: key })
      const before = qc.getQueryData<Conversation>(key)
      if (before) qc.setQueryData<Conversation>(key, { ...before, scope })
      return { before }
    },
    onError: (_e, _s, ctx) => ctx?.before && qc.setQueryData(key, ctx.before),
    onSuccess: (c) => qc.setQueryData(key, c),
  })
  return {
    /** What a new chat is created with; undefined = nothing chosen. */
    draft: draft?.map((s) => s.id) ?? first,
    /** An agent that cannot search the library has nothing to limit. */
    bar:
      about.agentId && !agent?.spec.tools?.includes('knowledge_search')
        ? undefined
        : {
            scope: id ? (chat?.scope ?? []) : (draft ?? items),
            onChange: id ? save.mutate : setDraft,
            error: save.error,
          },
  }
}
