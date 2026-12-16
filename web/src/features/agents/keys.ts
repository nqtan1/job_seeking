/** Query keys of the Agents screen. `agents` and `tools` are the keys Studio and Tools use too, so
 *  one change refreshes every screen that shows them. */
export const agentKeys = {
  agents: ['helpers'],
  agent: (id: string) => ['helpers', id],
  tools: ['tools'],
  pause: ['agents-pause'],
  permissions: ['permissions'],
}
