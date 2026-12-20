/** Query keys of the Automate screen, the same as Studio's (`helper-flows`), so a change
 *  on one screen refreshes the other. */
export const automateKeys = {
  flows: ['helper-flows'],
  flow: (id: string) => ['helper-flows', id],
}
