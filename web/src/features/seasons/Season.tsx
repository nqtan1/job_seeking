import { lazy, Suspense, type ComponentType } from 'react'
import { useSeasons } from './calendar'

// Decoration only: if its code cannot load, the masthead simply stays plain.
const SeasonMark = lazy<ComponentType>(() =>
  import('./SeasonMark').catch(() => ({ default: () => null })),
)

/** The masthead's place for the season; its drawings load after the page, and not at all when off. */
export function Season() {
  return (
    useSeasons()[0] !== 'off' && (
      <Suspense fallback={null}>
        <SeasonMark />
      </Suspense>
    )
  )
}
