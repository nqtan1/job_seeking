import type { components } from '@/lib/api/schema'

export type TodayItem = components['schemas']['TodayItem']
export type TodayLink = components['schemas']['Link']

const query = (pairs: Record<string, string | undefined>) => {
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(pairs)) if (v) q.set(k, v)
  const s = q.toString()
  return s ? `?${s}` : ''
}

/** Where a Today line leads: the one place that turns the server's `link` into an app path, so
 *  every line opens exactly its work, review, result or calendar block. */
export function pathOf({ route, ids }: TodayLink): string {
  switch (route) {
    case 'work':
      return `/work/${ids.work_id}${query({ session: ids.session_id, step: ids.step_id })}`
    case 'flow_run':
      // ponytail: Automate opens a run only inside its flow (`?flow=`); until the brief sends
      // `flow_id`, the run's own page (with its review) is the exact place.
      return ids.flow_id
        ? `/automate${query({ flow: ids.flow_id, run: ids.run_id, step: ids.node_id })}`
        : `/automations/runs/${ids.run_id}`
    case 'result':
      return `/automations/runs/${ids.result_id}` // a result is a flow run's answer (as in Results)
    case 'calendar':
      return `/${query({ block: ids.block_id })}` // no calendar screen yet: Today highlights it
  }
}

/** Whole days left before a review expires (0 = today), for "expires in N days". */
export const daysLeft = (iso: string, now: number) =>
  Math.max(0, Math.ceil((new Date(iso).getTime() - now) / 864e5))
