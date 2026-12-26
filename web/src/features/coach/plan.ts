/** A `make_plan` card's arguments are strings written by the server; what cannot be read is null,
 *  and the card then lists the arguments as they are. */
export type Plan = {
  steps: { title: string; who: string; with?: string }[]
  inputs: [string, string][]
}

export function parsePlan(args: Record<string, string>): Plan | null {
  try {
    const steps: unknown = JSON.parse(args.steps ?? '')
    const inputs: unknown = JSON.parse(args.inputs || '{}')
    if (!Array.isArray(steps)) return null
    // a job search has fixed steps, which the card words itself
    if (steps.length === 0 && args.kind !== 'job_search') return null
    if (!steps.every((s) => typeof s?.title === 'string' && typeof s?.who === 'string')) return null
    if (!inputs || typeof inputs !== 'object' || Array.isArray(inputs)) return null
    return {
      steps: steps as Plan['steps'],
      inputs: Object.entries(inputs).map(([k, v]) => [
        k,
        typeof v === 'string' ? v : JSON.stringify(v),
      ]),
    }
  } catch {
    return null
  }
}
