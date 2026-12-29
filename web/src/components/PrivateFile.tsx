import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, type ReactNode } from 'react'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Skeleton } from '@/components/Skeleton'
import { fileQuery, getFile } from '@/lib/files'

/** A picture of the person's own (`path`: its API path). */
export function PrivateImage(p: {
  path: string
  alt: string
  className?: string
  width?: number
  height?: number
}) {
  const { path, ...img } = p
  const { data: blob, error } = useQuery(fileQuery(path))
  // a `blob:` address of this tab only, which dies with the picture
  const show = useCallback(
    (el: HTMLImageElement | null) => {
      if (!el || !blob) return
      const url = URL.createObjectURL(blob)
      el.src = url
      return () => URL.revokeObjectURL(url)
    },
    [blob],
  )
  if (error) return <ErrorMessage error={error} />
  if (!blob) return <Skeleton className="h-24 w-full" />
  return <img ref={show} {...img} alt={p.alt} />
}

/** A text file of the person's own, read in place. */
export function PrivateText({ path, title }: { path: string; title: string }) {
  const text = useQuery({
    queryKey: ['file-text', path],
    queryFn: async (q) => (await fileQuery(path).queryFn(q)).text(),
  })
  if (text.isError) return <ErrorMessage error={text.error} />
  if (text.isPending) return <Skeleton className="h-60 w-full" />
  return (
    <pre
      tabIndex={0}
      aria-label={title}
      className="min-h-64 flex-1 overflow-auto rounded-lg border p-3 font-sans text-sm break-words whitespace-pre-wrap"
    >
      {text.data}
    </pre>
  )
}

/** Opens a file in a new tab, or saves it (`save`). Not a link: the file has no public address. */
export function FileButton(p: {
  path: string
  name: string
  save?: boolean
  label?: string
  className?: string
  children: ReactNode
}) {
  const qc = useQueryClient()
  const get = useMutation({ mutationFn: () => getFile(qc, p.path, p.name, !p.save) })
  return (
    <>
      <button
        type="button"
        aria-label={p.label}
        aria-busy={get.isPending || undefined}
        disabled={get.isPending}
        className={p.className}
        onClick={() => get.mutate()}
      >
        {p.children}
      </button>
      {get.isError && <ErrorMessage error={get.error} />}
    </>
  )
}
