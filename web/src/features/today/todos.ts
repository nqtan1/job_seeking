import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { DragEvent } from 'react'
import { api } from '@/lib/api/client'
import type { components } from '@/lib/api/schema'
import { unwrap } from '@/lib/api/unwrap'
import { useInvalidating } from '@/lib/query'

export type Todo = components['schemas']['TodoOut']
/** A line of another block that can go in the checklist; `source` names it, so it goes in once. */
export type Taken = { title: string; link: string; source: string }

export const MAX_TITLE = 200 // the server's limit
const KEY = ['todos']
const MIME = 'application/x-recruitai-todo'

/** The checklist: what is open, and what was ticked today (the person's own day). */
export const useTodos = () =>
  useQuery({
    queryKey: KEY,
    queryFn: async () => unwrap(await api.GET('/api/v1/todos')),
    select: (rows) => {
      const today = new Date().toDateString()
      return rows.filter((r) => !r.done_at || new Date(r.done_at).toDateString() === today)
    },
  })

export const useAddTodo = () =>
  useInvalidating(
    async ({ title, ...from }: { title: string } & Partial<Taken>) =>
      unwrap(
        await api.POST('/api/v1/todos', { body: { ...from, title: title.slice(0, MAX_TITLE) } }),
      ),
    [KEY],
  )

export const useRemoveTodo = () =>
  useInvalidating(
    async (id: string) =>
      void unwrap(
        await api.DELETE('/api/v1/todos/{todo_id}', { params: { path: { todo_id: id } } }),
      ),
    [KEY],
  )

/** The tick shows at once; a refusal puts it back. */
export function useTick() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, done }: { id: string; done: boolean }) =>
      void unwrap(
        await api.PATCH('/api/v1/todos/{todo_id}', {
          params: { path: { todo_id: id } },
          body: { done },
        }),
      ),
    onMutate: ({ id, done }) => {
      // not awaited: the box would jump back while a read is under way. A read that is stopped must
      // not put its own old rows back over the tick either (`revert`).
      void qc.cancelQueries({ queryKey: KEY }, { revert: false })
      const before = qc.getQueryData<Todo[]>(KEY)
      const done_at = done ? new Date().toISOString() : null
      qc.setQueryData<Todo[]>(KEY, (rows) =>
        rows?.map((r) => (r.id === id ? { ...r, done_at } : r)),
      )
      return { before }
    },
    onError: (_error, _vars, saved) => qc.setQueryData(KEY, saved?.before),
    onSettled: () => qc.invalidateQueries({ queryKey: KEY }),
  })
}

/** Makes a row draggable to the checklist. */
export const dragLine = (line: Taken) => ({
  draggable: true,
  onDragStart: (e: DragEvent) => {
    e.dataTransfer.setData(MIME, JSON.stringify(line))
    e.dataTransfer.effectAllowed = 'copyLink'
  },
})

export const carriesLine = (e: DragEvent) => e.dataTransfer.types.includes(MIME)

export const droppedLine = (e: DragEvent) => JSON.parse(e.dataTransfer.getData(MIME)) as Taken
