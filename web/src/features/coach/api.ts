import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { track } from '@/lib/analytics'
import { api } from '@/lib/api/client'
import { getAppCheckHeaders } from '@/lib/app-check'
import { getAuthHeaders } from '@/lib/auth'
import type { components } from '@/lib/api/schema'
import { unwrap } from '@/lib/api/unwrap'
import { useInvalidating } from '@/lib/query'
import { StreamCut } from './lib'

/** The user's conversations, the Assistant one included (`ChatList` decides what shows). */
export const useChats = () =>
  useQuery({
    queryKey: ['conversations'],
    queryFn: async () => unwrap(await api.GET('/api/v1/coach/conversations')),
  })

export const useConversation = (id: string | undefined) =>
  useQuery({
    queryKey: ['conversation', id],
    enabled: !!id,
    queryFn: async () =>
      unwrap(
        await api.GET('/api/v1/coach/conversations/{conversation_id}', {
          params: { path: { conversation_id: id! } },
        }),
      ),
  })

/** Attach, switch (a job id) or detach (null) the job in focus. */
export function useSetFocus(id: string | undefined) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (jobId: string | null) =>
      unwrap(
        await api.PATCH('/api/v1/coach/conversations/{conversation_id}', {
          params: { path: { conversation_id: id! } },
          body: { job_id: jobId },
        }),
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['conversation', id] }),
  })
}

export function useDeleteConversation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) =>
      unwrap(
        await api.DELETE('/api/v1/coach/conversations/{conversation_id}', {
          params: { path: { conversation_id: id } },
        }),
      ),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['conversations'] }),
  })
}

export const fetchMessages = async (id: string) =>
  unwrap(
    await api.GET('/api/v1/coach/conversations/{conversation_id}/messages', {
      // the newest ones: the Assistant conversation grows for ever
      params: { path: { conversation_id: id }, query: { latest: true } },
    }),
  )

export const useMessages = (id: string | undefined) =>
  useQuery({
    queryKey: ['messages', id],
    enabled: !!id,
    queryFn: () => fetchMessages(id!),
  })

/** Rate an answer (`rating` null takes it back). */
export const useRateAnswer = (chat: string | undefined) =>
  useInvalidating(
    async (v: { id: string; body: components['schemas']['RatingIn'] }) =>
      void unwrap(
        await api.PUT('/api/v1/coach/messages/{message_id}/rating', {
          params: { path: { message_id: v.id } },
          body: v.body,
        }),
      ),
    [['messages', chat ?? '']],
  )

/** A new chat, focused on a job and/or with a helper (null: the default coach) or a flow. */
export const createConversation = async (body: {
  job_id: string | null
  agent_id: string | null
  flow_id?: string
  scope?: string[]
}) => unwrap(await api.POST('/api/v1/coach/conversations', { body }))

export type Citation = components['schemas']['Citation']
export type ProposalMeta = components['schemas']['ProposalMeta']
export type InboxMeta = components['schemas']['InboxMeta']
export type StreamData = Record<string, unknown>
export type OnEvent = (name: string, data: StreamData) => void

const post = async (path: string, body: unknown, signal?: AbortSignal) =>
  fetch(path, {
    method: 'POST',
    signal,
    headers: {
      'Content-Type': 'application/json',
      ...(await getAuthHeaders()),
      ...(await getAppCheckHeaders()),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })

/** POST and read the Server-Sent Events reply, calling `onEvent` for each event (`context`,
 *  `step`, `token`, `citations`, `suggestions`, `notice`, `done`). Throws the problem+json body
 *  for a refusal before the first event, or `{code, detail, request_id}` for an `error` event (both
 *  render through `describeError`). */
async function stream(path: string, body: unknown, onEvent: OnEvent, signal?: AbortSignal) {
  const res = await post(path, body, signal)
  if (!res.ok || !res.body) throw await res.json().catch(() => ({}))

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  for (;;) {
    const { value, done } = await reader.read()
    // the proxy may close a long reply before its end: the server still finishes and stores it
    if (done) throw new StreamCut()
    buffer += value
    const blocks = buffer.split('\n\n')
    buffer = blocks.pop() ?? ''
    for (const block of blocks) {
      const name = /^event: (.*)$/m.exec(block)?.[1]
      if (!name) continue // a `: ping` heartbeat
      const data = JSON.parse(/^data: (.*)$/m.exec(block)?.[1] ?? '{}') as StreamData
      if (name === 'error')
        throw { code: data.code, detail: data.detail, request_id: data.request_id }
      onEvent(name, data)
      if (name === 'done') return
    }
  }
}

export const streamMessage = (
  conversationId: string,
  content: string,
  onEvent: OnEvent,
  signal?: AbortSignal,
  fileIds: string[] = [],
  model?: string,
  spoken = false,
) =>
  stream(
    `/api/v1/coach/conversations/${conversationId}/messages`,
    { content, file_ids: fileIds, model, spoken },
    onEvent,
    signal,
  ).then(() => track('chat_sent'))

/** Re-answer the last message; the new reply replaces the old one. */
export const regenerateReply = (
  conversationId: string,
  onEvent: OnEvent,
  signal?: AbortSignal,
  model?: string,
) => stream(`/api/v1/coach/conversations/${conversationId}/regenerate`, { model }, onEvent, signal)

/** Where a proposed action stands, as its card shows it (a UI state, not an API type). */
export type ActionStatus = 'pending' | 'done' | 'cancelled' | 'failed' | 'expired'

/** Confirm or cancel an action the chat proposed. A 410 means it expired; any other refusal
 *  (409: already decided) is a failure with its problem code. `result` holds the tool's outputs
 *  (e.g. `run_id`, `flow_id`) once done. */
export async function decideAction(
  conversationId: string,
  actionId: string,
  decision: 'confirm' | 'cancel',
): Promise<{ status: ActionStatus; code: string | null; result?: Record<string, string> | null }> {
  const { data, error, response } = await api.POST(
    '/api/v1/coach/conversations/{conversation_id}/actions/{action_id}',
    {
      params: { path: { conversation_id: conversationId, action_id: actionId } },
      body: { decision },
    },
  )
  if (data) return { status: data.status, code: data.code ?? null, result: data.result }
  if (response.status === 410) return { status: 'expired', code: 'expired' }
  if (response.status === 409) return { status: 'failed', code: 'decided' }
  return { status: 'failed', code: error && 'code' in error ? error.code : null }
}
