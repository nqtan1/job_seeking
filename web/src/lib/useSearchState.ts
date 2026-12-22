import { useCallback } from 'react'
import { useSearchParams, type NavigateOptions } from 'react-router'

/** View state kept in the URL (so a link lands on the same view): the named keys as strings ('' when absent).
 *  `set` merges a patch, drops empty values and replaces the history entry. */
export function useSearchState<K extends string>(keys: readonly K[]) {
  const [params, setParams] = useSearchParams()
  const state = Object.fromEntries(keys.map((k) => [k, params.get(k) ?? ''])) as Record<K, string>
  const set = useCallback(
    (patch: Partial<Record<K, string>>, options?: NavigateOptions) =>
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          for (const [k, v] of Object.entries<string | undefined>(patch))
            if (v) next.set(k, v)
            else next.delete(k)
          return next
        },
        { replace: true, ...options },
      ),
    [setParams],
  )
  return [state, set] as const
}
