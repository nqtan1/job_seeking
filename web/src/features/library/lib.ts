export const GROUPS = ['research', 'job', 'personal', 'learning'] as const
export const KINDS = ['paper', 'web'] as const
/** Where a paper stands for the agents (`search_state` of the API), in the order shown. */
export const STATES = ['ready', 'pending', 'failed', 'no_text', 'off'] as const
export type State = (typeof STATES)[number]
export const isState = (s: string): s is State => STATES.includes(s as State)
export type Group = (typeof GROUPS)[number]

/** The dot before a title: one colour per group (literal class names so Tailwind keeps them). */
export const DOT: Record<Group, string> = {
  research: 'bg-group-research',
  job: 'bg-group-job',
  personal: 'bg-group-personal',
  learning: 'bg-group-learning',
}
export const isGroup = (g: string | null): g is Group => GROUPS.includes(g as Group)
/** The Reader's frame height: most of the window, so a page as wide as the column is comfortable to read. */
export const previewHeight = () => Math.max(520, Math.round(window.innerHeight * 0.75))
