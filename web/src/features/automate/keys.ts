/** Query keys of the Automate screen, the same as Studio's (`helper-flows`, `tools`), so a change
 *  on one screen refreshes the other. */
export const automateKeys = {
  flows: ['helper-flows'],
  flow: (id: string) => ['helper-flows', id],
  run: (id: string, at: string) => ['flow-run', id, at],
  tools: ['tools'],
}
