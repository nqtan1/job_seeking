/** Query keys of the Inbox (its lines and flow reviews come from `lib/inbox`). Most are the keys other
 *  screens use for the same request (the run page, Tools' accounts), so one change refreshes all. */
export const inboxKeys = {
  runs: ['helper-runs'],
  run: (id: string) => ['helper-run', id],
  results: ['results'],
  /** `GET /today`: its `needs_you` are the reviews (Today reads it too). */
  today: ['today'],
  steps: (sessionId: string) => ['sessions', sessionId, 'steps'],
  /** Every work query (list and each work): a decision moves the work on. */
  works: ['works'],
  connections: ['connections'],
}
