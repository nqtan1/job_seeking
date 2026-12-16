import { catalogs, registerMessages, type Key, type useT } from '@/i18n'
import { steps } from '@/i18n/messages/steps'

registerMessages(steps) // tool names live with the step words

/** A registry tool's text, or its id when a new pack ships without one yet. */
export const toolText = (
  t: ReturnType<typeof useT>,
  id: string,
  part: 'name' | 'short' | 'about',
) => {
  const key = `helpers.tool.${id}.${part}`
  return key in catalogs.en ? t(key as Key) : part === 'name' ? id : ''
}
