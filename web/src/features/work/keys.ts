/** Query keys of the Work screen (one place, so a change refreshes exactly what it should). */
export const workKeys = {
  all: ['works'] as const,
  list: ['works', 'list'] as const,
  work: (id: string) => ['works', 'item', id] as const,
  sources: (id: string) => ['works', 'sources', id] as const,
  claims: (id: string) => ['works', 'claims', id] as const,
  trace: (id: string, sessionId: string, at: string) =>
    ['works', 'trace', id, sessionId, at] as const,
  /** `at` changes as the live session moves on, so the stored steps are read again. */
  steps: (sessionId: string, at: string) => ['sessions', sessionId, 'steps', at] as const,
}
