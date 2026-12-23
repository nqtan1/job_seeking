export const GROUPS = ['research', 'job', 'personal', 'learning'] as const
export const KINDS = ['paper', 'web'] as const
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
