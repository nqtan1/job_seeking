import type { QueryClient } from '@tanstack/react-query'
import { getAppCheckHeaders } from '@/lib/app-check'
import { getAuthHeaders } from '@/lib/auth'

/** What a browser shows without running it. Anything else (HTML, SVG) gets a type that is only ever
 *  saved: a `blob:` page has our own origin, so a script in it would act as the person. */
const SHOWN = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'image/gif']
const SAVED = 'application/octet-stream'

function safeType(mime: string) {
  const type = mime.split(';')[0].trim().toLowerCase()
  if (SHOWN.includes(type)) return type
  return type === 'text/plain' || type === 'text/markdown' ? 'text/plain;charset=utf-8' : SAVED
}

/** A private file by its API path. Files have no address that works without the sign-in, so an
 *  `href` or `src` cannot reach one: it is read with the person's token and shown from memory. */
async function loadFile(path: string, signal?: AbortSignal): Promise<Blob> {
  if (!path.startsWith('/api/')) throw new Error('not a file of this app') // the token stays here
  const [auth, appCheck] = await Promise.all([getAuthHeaders(), getAppCheckHeaders()])
  const res = await fetch(path, { signal, cache: 'no-store', headers: { ...auth, ...appCheck } })
  if (!res.ok) throw await res.json().catch(() => ({}))
  return new Blob([await res.arrayBuffer()], {
    type: safeType(res.headers.get('content-type') ?? ''),
  })
}

export const fileQuery = (path: string) => ({
  queryKey: ['file', path],
  queryFn: ({ signal }: { signal?: AbortSignal }) => loadFile(path, signal),
  staleTime: Infinity, // a changed file has a new id, so a new path
})

function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  Object.assign(document.createElement('a'), { href: url, download: name }).click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/** Save the file, or open it in a new tab when a browser can show it. Call it from a click. */
export async function getFile(qc: QueryClient, path: string, name: string, open: boolean) {
  // opened before the wait: later, the browser would block it as a pop-up
  const tab = open ? window.open('', '_blank') : null
  if (tab) tab.opener = null
  try {
    const blob = qc.getQueryData<Blob>(fileQuery(path).queryKey) ?? (await loadFile(path))
    if (!tab || tab.closed || blob.type === SAVED) {
      tab?.close()
      return saveBlob(blob, name)
    }
    const url = URL.createObjectURL(blob)
    tab.location.replace(url)
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  } catch (e) {
    tab?.close()
    throw e
  }
}
