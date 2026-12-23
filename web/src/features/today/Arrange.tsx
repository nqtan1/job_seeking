import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, GripVertical, Plus, X } from 'lucide-react'
import { type DragEvent, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from 'cn'
import { type Column, inColumn, keyOf, MAX_BLOCKS, place, shift, type TodayBlock } from './layout'
import { useTodayText } from './messages'
import { useBlockName } from './useBlockName'

const MIME = 'application/x-today-block'

/** A column of Today while it is arranged: each block is a card to drag, rename, move or take away.
 *  The buttons do everything the drag does. */
export function ArrangeColumn({
  column,
  blocks,
  onChange,
  onAdd,
  className,
}: {
  column: Column
  blocks: TodayBlock[]
  onChange: (blocks: TodayBlock[]) => void
  onAdd: () => void
  className?: string
}) {
  const t = useTodayText()
  const [over, setOver] = useState<string | null>(null) // the card the drop goes before, or the end
  const own = inColumn(blocks, column)
  const drop = (before: string | undefined) => ({
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes(MIME)) return
      e.preventDefault()
      e.stopPropagation()
      setOver(before ?? 'end')
    },
    onDragLeave: () => setOver(null),
    onDrop: (e: DragEvent) => {
      const key = e.dataTransfer.getData(MIME)
      if (!key) return
      e.preventDefault()
      e.stopPropagation()
      setOver(null)
      onChange(place(blocks, key, column, before))
    },
  })
  return (
    <section
      aria-label={t(`w.col_${column}`)}
      {...drop(undefined)}
      className={cn(
        'min-w-0 space-y-3 rounded-(--control-radius) border border-dashed border-rule p-3 pane:overflow-y-auto',
        over === 'end' && 'border-vermilion',
        className,
      )}
    >
      <h2 className="t-caps">{t(`w.col_${column}`)}</h2>
      <ul className="space-y-3">
        {own.map((b, i) => (
          <Card
            key={keyOf(b)}
            block={b}
            first={i === 0}
            last={i === own.length - 1}
            blocks={blocks}
            onChange={onChange}
            target={over === keyOf(b)}
            drop={drop(keyOf(b))}
          />
        ))}
      </ul>
      <Button
        variant="outline"
        className="w-full"
        disabled={blocks.length >= MAX_BLOCKS}
        onClick={onAdd}
      >
        <Plus data-icon="inline-start" />
        {t('w.add')}
      </Button>
      {blocks.length >= MAX_BLOCKS && (
        <p className="t-note">{t('w.full', { n: String(MAX_BLOCKS) })}</p>
      )}
    </section>
  )
}

// a card that changes column is a new element: the one that takes its place gets the focus back
let focusNext: string | null = null

function Card(p: {
  block: TodayBlock
  first: boolean
  last: boolean
  blocks: TodayBlock[]
  onChange: (blocks: TodayBlock[]) => void
  target: boolean
  drop: object
}) {
  const t = useTodayText()
  const { block, blocks } = p
  const key = keyOf(block)
  const usual = useBlockName()({ ...block, title: null })
  const name = block.title || usual
  const card = useRef<HTMLLIElement>(null)
  useEffect(() => {
    if (focusNext !== key) return
    focusNext = null
    card.current?.focus()
  }, [key, blocks])
  const move = (next: TodayBlock[]) => {
    focusNext = key
    p.onChange(next)
  }
  const across: Column = block.column === 'left' ? 'right' : 'left'
  const Across = across === 'left' ? ArrowLeft : ArrowRight
  const tool = (label: string) => ({
    size: 'icon' as const,
    variant: 'ghost' as const,
    'aria-label': `${label}: ${name}`,
    title: label,
  })
  return (
    <li
      ref={card}
      tabIndex={-1}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(MIME, key)
        e.dataTransfer.effectAllowed = 'move'
      }}
      {...p.drop}
      className={cn(
        'space-y-2 rounded-(--control-radius) border border-rule bg-sheet p-2 outline-offset-2 focus:outline-2 focus:outline-vermilion',
        p.target && 'border-t-2 border-t-vermilion',
      )}
    >
      <div className="flex items-center gap-2">
        <GripVertical aria-hidden className="size-4 shrink-0 cursor-grab text-soft" />
        <Input
          aria-label={t('w.name', { name: usual })}
          maxLength={60}
          value={block.title ?? ''}
          placeholder={usual}
          onChange={(e) =>
            p.onChange(
              blocks.map((b) => (b === block ? { ...b, title: e.target.value || null } : b)),
            )
          }
        />
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <Button
          {...tool(t('w.up'))}
          disabled={p.first}
          onClick={() => move(shift(blocks, key, -1))}
        >
          <ArrowUp />
        </Button>
        <Button
          {...tool(t('w.down'))}
          disabled={p.last}
          onClick={() => move(shift(blocks, key, 1))}
        >
          <ArrowDown />
        </Button>
        <Button {...tool(t(`w.to_${across}`))} onClick={() => move(place(blocks, key, across))}>
          <Across />
        </Button>
        {block.kind === 'needs' ? (
          <span className="t-ui ml-auto text-soft">{t('w.stays')}</span>
        ) : (
          <Button
            {...tool(t('w.remove'))}
            className="ml-auto"
            onClick={() => p.onChange(blocks.filter((b) => b !== block))}
          >
            <X />
          </Button>
        )}
      </div>
      {block.kind === 'flow' && <p className="t-ui text-soft">{t('w.keeps_running')}</p>}
    </li>
  )
}
