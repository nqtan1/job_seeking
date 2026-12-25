import { cn } from 'cn'
import { useRef, useState } from 'react'

const MIN = 25
const MAX = 75
const clamp = (n: number) => Math.min(MAX, Math.max(MIN, n))

function saved(key: string, first: number) {
  try {
    return clamp(Number(localStorage.getItem(key)) || first)
  } catch {
    return first // storage blocked: the standard width
  }
}

/** Two columns the person sizes (from lg; under it they stack): drag the line between them, or focus it and
 *  use the arrows; a double click puts the standard width back. `name` keeps the choice in this browser.
 *  `left` and `right` are the grid's own children, so a workspace column (`SCROLL`) works as in `Split`. */
export function Splitter(p: {
  name: string
  label: string
  /** The left column's standard share, in %. */
  first: number
  left: React.ReactNode
  /** Nothing = the left column alone, at full width (it stays mounted when the right one closes). */
  right?: React.ReactNode
  /** As tall as its room at every size; under lg one column at a time, the right one when it is there. */
  fill?: boolean
}) {
  const key = `split:${p.name}`
  const [share, setShare] = useState(() => saved(key, p.first))
  // the drag writes the width straight to the page: nothing renders and nothing is saved until the end
  const dragged = useRef<number | null>(null)
  const show = (grid: HTMLElement, n: number) => {
    dragged.current = clamp(n)
    grid.style.setProperty('--left', `${dragged.current}%`)
  }
  const move = (n: number) => {
    const next = clamp(n)
    setShare(next)
    try {
      localStorage.setItem(key, String(next))
    } catch {
      // storage blocked: the width holds until the page is left
    }
  }
  return (
    <div
      style={{ '--left': `${share}%` } as React.CSSProperties}
      className={cn(
        'grid gap-8 pane:min-h-80 pane:flex-1 pane:grid-rows-[minmax(0,1fr)]',
        p.fill && 'min-h-64 flex-1 grid-rows-[minmax(0,1fr)]',
        p.fill && p.right && 'max-lg:[&>:first-child]:hidden',
        p.right && 'lg:grid-cols-[minmax(0,var(--left))_2rem_minmax(0,1fr)] lg:gap-x-0',
      )}
    >
      {p.left}
      {p.right && (
        <div
          role="separator"
          tabIndex={0}
          aria-orientation="vertical"
          aria-label={p.label}
          title={p.label}
          aria-valuemin={MIN}
          aria-valuemax={MAX}
          aria-valuenow={Math.round(share)}
          className="group hidden cursor-col-resize touch-none justify-center outline-offset-[-2px] select-none focus-visible:outline-2 focus-visible:outline-vermilion lg:flex"
          // captured: the drag goes on over the document (an iframe would swallow the pointer)
          onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
          onPointerMove={(e) => {
            if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
            const grid = e.currentTarget.parentElement!
            const box = grid.getBoundingClientRect()
            const half = e.currentTarget.offsetWidth / 2
            show(grid, ((e.clientX - half - box.left) / box.width) * 100)
          }}
          onLostPointerCapture={() => {
            if (dragged.current !== null) move(dragged.current)
            dragged.current = null
          }}
          onDoubleClick={() => move(p.first)}
          onKeyDown={(e) => {
            const to = { ArrowLeft: share - 5, ArrowRight: share + 5, Home: MIN, End: MAX }[e.key]
            if (to === undefined) return
            e.preventDefault()
            move(to)
          }}
        >
          <span
            aria-hidden
            className="w-px bg-rule group-hover:w-0.5 group-hover:bg-vermilion group-active:w-0.5 group-active:bg-vermilion"
          />
        </div>
      )}
      {p.right}
    </div>
  )
}
