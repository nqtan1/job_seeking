/** Query keys of the Agents screen. `agents` is the key Studio uses too, so
 *  one change refreshes every screen that shows them. */
export const agentKeys = {
  agents: ['helpers'],
  agent: (id: string) => ['helpers', id],
  pause: ['agents-pause'],
  permissions: ['permissions'],
  skills: ['skills'],
}
