import { Check, Plus, X } from 'lucide-react'
import { startTransition, useOptimistic, useRef, useState } from 'react'
import { Link } from 'react-router'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ProgressBar } from '@/components/ProgressBar'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/lib/toast'
import { cn } from 'cn'
import {
  carriesLine,
  droppedLine,
  MAX_TITLE,
  useAddTodo,
  useRemoveTodo,
  useTick,
  useTodos,
  type Taken,
  type Todo,
} from './todos'
import { Block } from './Lines'
import { useTodayText } from './messages'

const FOCUS = 'outline-offset-2 focus-visible:outline-2 focus-visible:outline-vermilion'
const ICON = cn(
  'grid size-8 shrink-0 place-items-center rounded-(--control-radius) text-soft hover:text-ink pointer-coarse:size-11',
  FOCUS,
)

/** The person's own list, under the agenda: typed lines, and lines taken from "Needs you" and the
 *  job search (their + button, or dragged here). Ticking one changes this list only.
 *  Its height never depends on how many lines it holds: they scroll inside. */
export function Checklist({ title }: { title?: string | null }) {
  const t = useTodayText()
  const todos = useTodos()
  const add = useAddTodo()
  const tick = useTick()
  const remove = useRemoveTodo()
  const input = useRef<HTMLInputElement>(null)
  const [text, setText] = useState('')
  const [over, setOver] = useState(false)
  const rows = todos.data ?? []
  const done = rows.filter((r) => r.done_at).length
  const count = t('d.list_count', { done: String(done), all: String(rows.length) })
  return (
    <Block
      id="checklist"
      title={title || t('d.list')}
      count={rows.length}
      note={todos.data && t('d.list_none')}
      className={cn(
        'transition-colors pane:h-[clamp(13rem,30dvh,18rem)] pane:shrink-0',
        over && 'border-vermilion bg-vermilion/5',
      )}
      drop={{
        onDragOver: (e) => {
          if (!carriesLine(e)) return
          e.preventDefault()
          setOver(true)
        },
        onDragLeave: (e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false)
        },
        onDrop: (e) => {
          setOver(false)
          if (!carriesLine(e)) return
          e.preventDefault()
          add.mutate(droppedLine(e))
        },
      }}
      footer={
        <>
          {done > 0 && <ProgressBar label={count} value={(100 * done) / rows.length} />}
          <p role="status" className={cn(done > 0 && 'py-1')}>
            {done > 0 && (done === rows.length ? t('d.list_all') : count)}
          </p>
          <form
            className="flex items-center gap-2 pb-0.5"
            onSubmit={(e) => {
              e.preventDefault()
              const what = text.trim()
              if (what && !add.isPending)
                add.mutate({ title: what }, { onSuccess: () => setText('') })
            }}
          >
            <Input
              ref={input}
              value={text}
              maxLength={MAX_TITLE}
              aria-label={t('d.list_new')}
              placeholder={t('d.list_new')}
              onChange={(e) => setText(e.target.value)}
            />
            <Button type="submit" size="sm" variant="outline" disabled={!text.trim()}>
              {t('d.list_add')}
            </Button>
          </form>
          <ErrorMessage error={todos.error ?? add.error ?? tick.error ?? remove.error} />
        </>
      }
    >
      <ul>
        {rows.map((r) => (
          <Row
            key={r.id}
            todo={r}
            onTick={(on) => tick.mutateAsync({ id: r.id, done: on })}
            onRemove={() => remove.mutate(r.id, { onSuccess: () => input.current?.focus() })}
          />
        ))}
      </ul>
    </Block>
  )
}

/** A line: ticking it draws the stroke through its words. */
function Row({
  todo,
  onTick,
  onRemove,
}: {
  todo: Todo
  onTick: (done: boolean) => Promise<unknown>
  onRemove: () => void
}) {
  const t = useTodayText()
  // the list hears of the tick a moment after the click: without this the box is drawn unticked first
  const [done, setDone] = useOptimistic(!!todo.done_at)
  const onToggle = (on: boolean) =>
    startTransition(async () => {
      setDone(on)
      await onTick(on).catch(() => {}) // said by the list's own message
    })
  const words = cn(
    'bg-[linear-gradient(currentColor,currentColor)] bg-[position:0_55%] bg-no-repeat transition-[background-size,color] duration-(--motion-base)',
    done ? 'bg-[length:100%_1px] text-soft' : 'bg-[length:0%_1px] text-ink',
  )
  return (
    <li className="flex items-center gap-2 border-b border-rule last:border-b-0">
      <input
        type="checkbox"
        checked={done}
        aria-label={t('d.list_tick', { what: todo.title })}
        onChange={(e) => onToggle(e.target.checked)}
        className={cn(
          'size-5 shrink-0 cursor-pointer accent-vermilion pointer-coarse:size-6',
          FOCUS,
        )}
      />
      <span className="min-w-0 flex-1 py-2 text-[15px] leading-snug break-words">
        {todo.link ? (
          <Link to={todo.link} className={cn(words, 'hover:text-vermilion', FOCUS)}>
            {todo.title}
          </Link>
        ) : (
          <span className={words}>{todo.title}</span>
        )}
      </span>
      <button
        type="button"
        aria-label={t('d.list_remove', { what: todo.title })}
        onClick={onRemove}
        className={ICON}
      >
        <X className="size-4" aria-hidden />
      </button>
    </li>
  )
}

/** Puts a line of another block in the checklist; once it is there, says so instead. */
export function TakeButton({ line }: { line: Taken }) {
  const t = useTodayText()
  const add = useAddTodo()
  const there = useTodos().data?.some((r) => r.source === line.source)
  if (there)
    return (
      <span role="img" aria-label={t('d.list_there')} className={cn(ICON, 'hover:text-soft')}>
        <Check className="size-4" aria-hidden />
      </span>
    )
  const label = t('d.list_take', { what: line.title })
  return (
    <button
      type="button"
      aria-label={label}
      title={t('d.list_hint')}
      disabled={add.isPending}
      onClick={() =>
        add.mutate(line, {
          onSuccess: () => toast(t('d.list_added')),
          onError: () => toast(t('d.list_failed')),
        })
      }
      className={ICON}
    >
      <Plus className="size-4" aria-hidden />
    </button>
  )
}
