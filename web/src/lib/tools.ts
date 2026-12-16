import { useQuery } from '@tanstack/react-query'
import { useMe } from '@/features/settings/api'
import { catalogs, registerMessages, type Key, type useT } from '@/i18n'
import { steps } from '@/i18n/messages/steps'
import { api } from '@/lib/api/client'
import type { components } from '@/lib/api/schema'
import { unwrap } from '@/lib/api/unwrap'

registerMessages(steps) // tool names live with the step words

export type Tool = components['schemas']['ToolOut']

/** The tools of the packs that are on. The endpoint lives with helpers: off means it does not exist. */
export function useTools() {
  const on = !!useMe().data?.helpers_enabled
  return useQuery({
    queryKey: ['tools'],
    enabled: on,
    staleTime: Infinity, // code, not data: it changes with a deploy
    queryFn: async () => unwrap(await api.GET('/api/v1/tools')),
  })
}

/** Is the tools service alive? Asked when a page that shows it opens or on "Check again", never on
 *  a timer: an idle service must be allowed to scale to zero. */
export const useToolsStatus = () =>
  useQuery({
    queryKey: ['tools-status'],
    staleTime: Infinity,
    queryFn: async () => unwrap(await api.GET('/api/v1/tools/status')),
  })

/** A registry tool's text, or its id when a new pack ships without one yet. */
export const toolText = (
  t: ReturnType<typeof useT>,
  id: string,
  part: 'name' | 'short' | 'about',
) => {
  const key = `helpers.tool.${id}.${part}`
  return key in catalogs.en ? t(key as Key) : part === 'name' ? id : ''
}

/** A flow save problem in the interface language (the server's message is English). Reads the
 *  Studio catalog, which the calling screen registers. */
export const issueText = (t: ReturnType<typeof useT>, code: string) => {
  const key = `helpers.issue.${code}`
  return t((key in catalogs.en ? key : 'helpers.issue.generic') as Key)
}
