import type { components } from '@/lib/api/schema'

const WEEK = 7 * 864e5

/** Applications sent more than a week ago with no answer yet: time to follow up. Pure, and on
 *  its own file so the shell's badge does not pull Home's data hooks into the first load; Home's
 *  reminder counts with it too. */
export const followUps = (
  apps: Pick<components['schemas']['ApplicationOut'], 'status' | 'applied_at'>[],
  now: number,
) =>
  apps.filter(
    (a) => a.status === 'applied' && a.applied_at && now - Date.parse(a.applied_at) > WEEK,
  ).length
