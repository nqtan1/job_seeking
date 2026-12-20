/** Query keys of the Inbox (its lines, `/today` and flow reviews come from `lib`). Most are the keys
 *  other screens use for the same request (Today, Tools' accounts), so one change refreshes all. */
export const inboxKeys = {
  /** `GET /today`: its `needs_you` are the reviews (`lib/inbox` `useToday`). */
  today: ['today'],
  steps: (sessionId: string) => ['sessions', sessionId, 'steps'],
  /** Every work query (list and each work): a decision moves the work on. */
  works: ['works'],
  connections: ['connections'],
}
