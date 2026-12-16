/** Query keys of the Tools screen. `status` and `connections` are the keys Studio uses too, so one
 *  change refreshes both screens. */
export const toolKeys = {
  status: ['tools-status'],
  settings: (id: string) => ['tool-settings', id],
  connections: ['connections'],
  mcp: ['mcp-servers'],
  checks: ['tool-checks'],
}
