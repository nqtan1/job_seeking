import { useQuery } from '@tanstack/react-query'
import { useState, type ClipboardEvent, type DragEvent } from 'react'
import { api } from '@/lib/api/client'
import type { components } from '@/lib/api/schema'
import { unwrap } from '@/lib/api/unwrap'
import { workKeys } from '@/features/work/keys'
import { useInvalidating } from '@/lib/query'

export type ChatFile = components['schemas']['ChatFileOut']

// the same limits as the API (backend tests/unit/test_schemas.py compares them)
export const MAX_FILES = 5
export const MAX_FILE_BYTES = 10 * 1024 * 1024
const READABLE = ['png', 'jpg', 'jpeg', 'webp', 'pdf', 'docx', 'md', 'markdown', 'txt', 'csv']
/** What the file picker offers. The API decides on the content. */
export const ACCEPT = [...READABLE.map((e) => `.${e}`), 'image/png', 'image/jpeg'].join(',')

/** Why a file cannot be sent, as an error code of the API, or null. */
export const refusal = (f: File) =>
  !READABLE.includes(f.name.split('.').pop()!.toLowerCase()) && !f.type.startsWith('text/')
    ? 'file_unsupported'
    : f.size > MAX_FILE_BYTES
      ? 'file_too_large'
      : f.size === 0
        ? 'file_empty'
        : null

export type Refused = { name: string; code: string }

/** The files picked for the next message. They are uploaded when it is sent, so nothing is stored
 *  for a message nobody sends. */
export function useDraftFiles() {
  const [files, setFiles] = useState<File[]>([])
  const [refused, setRefused] = useState<Refused[]>([])
  const add = (picked: File[]) => {
    const bad = picked.flatMap((f) => {
      const code = refusal(f)
      return code ? [{ name: f.name, code }] : []
    })
    const good = picked.filter((f) => !refusal(f))
    const room = Math.max(MAX_FILES - files.length, 0)
    setFiles([...files, ...good.slice(0, room)])
    setRefused([...bad, ...good.slice(room).map((f) => ({ name: f.name, code: 'too_many_files' }))])
  }
  const remove = (file: File) => {
    setFiles((all) => all.filter((f) => f !== file))
    setRefused([])
  }
  const reset = (to: File[] = []) => {
    setFiles(to)
    setRefused([])
  }
  /** Put a message's files back, before those picked since. */
  const restore = (sent: File[]) => setFiles((now) => [...sent, ...now].slice(0, MAX_FILES))
  return { files, refused, add, remove, reset, restore }
}
export type DraftFiles = ReturnType<typeof useDraftFiles>

/** Files dropped on a message box or pasted in it (a screenshot too). `box` goes on the element around
 *  the box, `onPaste` on its text field. */
export function useFileDrop(draft: DraftFiles, disabled: boolean) {
  const [over, setOver] = useState(false)
  const take = (e: { preventDefault: () => void }, list: FileList) => {
    if (!list.length) return // text dropped or pasted: the browser's own way
    e.preventDefault()
    if (!disabled) draft.add([...list])
  }
  const box = {
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes('Files')) return
      e.preventDefault() // also while disabled: a drop must never leave the page
      setOver(true)
    },
    onDragLeave: () => setOver(false),
    onDrop: (e: DragEvent) => {
      setOver(false)
      take(e, e.dataTransfer.files)
    },
  }
  return { over, box, onPaste: (e: ClipboardEvent) => take(e, e.clipboardData.files) }
}

/** Where a file lives: one chat or one work, the only place that reads it. */
export type Home = { chat: string } | { work: string }

const asForm = (b: { file: string }) => {
  const form = new FormData()
  form.set('file', b.file as unknown as Blob)
  return form
}

export async function uploadFile(home: Home, file: File, signal?: AbortSignal) {
  const sent = {
    signal,
    // typed as `string` by the OpenAPI document (no binary format): the real File is sent
    body: { file: file as unknown as string },
    bodySerializer: asForm,
  }
  const kept = unwrap(
    'chat' in home
      ? await api.POST('/api/v1/coach/conversations/{conversation_id}/files', {
          ...sent,
          params: { path: { conversation_id: home.chat } },
        })
      : await api.POST('/api/v1/works/{work_id}/files', {
          ...sent,
          params: { path: { work_id: home.work } },
        }),
  )
  return kept.id
}

/** One file with its text and a signed link, asked again before the link expires. */
export const useChatFile = (home: Home, id: string) =>
  useQuery({
    queryKey: ['chat-file', home, id],
    staleTime: 10 * 60_000,
    queryFn: async () =>
      unwrap(
        'chat' in home
          ? await api.GET('/api/v1/coach/conversations/{conversation_id}/files/{file_id}', {
              params: { path: { conversation_id: home.chat, file_id: id } },
            })
          : await api.GET('/api/v1/works/{work_id}/files/{file_id}', {
              params: { path: { work_id: home.work, file_id: id } },
            }),
      ),
  })

export const useRemoveChatFile = (home: Home) =>
  useInvalidating(
    async (id: string) =>
      unwrap(
        'chat' in home
          ? await api.DELETE('/api/v1/coach/conversations/{conversation_id}/files/{file_id}', {
              params: { path: { conversation_id: home.chat, file_id: id } },
            })
          : await api.DELETE('/api/v1/works/{work_id}/files/{file_id}', {
              params: { path: { work_id: home.work, file_id: id } },
            }),
      ),
    'chat' in home ? [['messages', home.chat], ['conversations']] : [[...workKeys.work(home.work)]],
  )

export const fileSize = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`
