/** Query keys of the library (one place, so a change refreshes exactly what it should). */
export const libraryKeys = {
  all: ['library'] as const,
  list: (f: { group: string; kind: string; state: string; q: string }) =>
    ['library', 'list', f] as const,
  item: (id: string) => ['library', 'item', id] as const,
  collections: ['library', 'collections'] as const,
  scope: (ids: string[]) => ['library', 'scope', ids] as const,
  index: ['library', 'index'] as const,
  graph: ['library', 'graph'] as const,
  tidy: ['library', 'tidy'] as const,
}
