import type { components } from '@/lib/api/schema'

export type TodayBlock = components['schemas']['TodayBlock']
export type Kind = TodayBlock['kind']
export type Column = TodayBlock['column']

/** The server's cap (identity/schemas.py MAX_TODAY_BLOCKS): the page stops offering more there. */
export const MAX_BLOCKS = 12

/** Today as it comes (ADR 0074), and what the built-in blocks of the "Add" panel are. */
export const STANDARD: TodayBlock[] = [
  { kind: 'calendar', column: 'left' },
  { kind: 'checklist', column: 'left' },
  { kind: 'needs', column: 'right' },
  { kind: 'todo', column: 'right' },
  { kind: 'running', column: 'right' },
  { kind: 'results', column: 'right' },
]

/** A block is on the page once, so its kind (or its flow) names it. */
export const keyOf = (b: TodayBlock) => b.flow_id ?? b.kind

export const inColumn = (blocks: TodayBlock[], column: Column) =>
  blocks.filter((b) => b.column === column)

/** Puts a block in a column, before another one, or last. */
export function place(
  blocks: TodayBlock[],
  key: string,
  column: Column,
  before?: string,
): TodayBlock[] {
  const moved = blocks.find((b) => keyOf(b) === key)
  if (!moved || key === before) return blocks
  const rest = blocks.filter((b) => b !== moved)
  const at = rest.findIndex((b) => keyOf(b) === before)
  return rest.toSpliced(at < 0 ? rest.length : at, 0, { ...moved, column })
}

/** One step up (-1) or down (1) among the blocks of its column. */
export function shift(blocks: TodayBlock[], key: string, by: -1 | 1): TodayBlock[] {
  const block = blocks.find((b) => keyOf(b) === key)
  if (!block) return blocks
  const own = inColumn(blocks, block.column)
  const to = own.indexOf(block) + by
  if (to < 0 || to >= own.length) return blocks
  const next = own[by < 0 ? to : to + 1]
  return place(blocks, key, block.column, next && keyOf(next))
}
