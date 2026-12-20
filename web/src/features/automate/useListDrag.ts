import { type DragEvent, useEffect, useRef, useState } from 'react'
import { finalIndex, type Step, STEP_MIME, TOOL_MIME } from './lib'

/** Drag state of the step list: the drop line (the gap before row `gap`), the lifted step of the
 *  keyboard path, the text announced to screen readers, and the drag-over / drop handlers. */
export function useListDrag(
  steps: Step[],
  onReorder: (id: string, to: number) => void,
  onAdd: (tool: string, at?: number) => void,
) {
  const [gap, setGap] = useState<number | null>(null)
  const [lift, setLift] = useState<{ id: string; from: number } | null>(null)
  const [said, say] = useState('')
  const root = useRef<HTMLOListElement>(null)
  useEffect(() => {
    // a moved row can lose focus when the browser re-inserts it: give it back to the grip
    if (lift) root.current?.querySelector<HTMLElement>(`[data-grip="${lift.id}"]`)?.focus()
  }, [lift, steps])
  const accepts = (e: DragEvent) =>
    e.dataTransfer.types.includes(STEP_MIME) || e.dataTransfer.types.includes(TOOL_MIME)
  const over = (at: (e: DragEvent<HTMLLIElement>) => number) => (e: DragEvent<HTMLLIElement>) => {
    if (!accepts(e)) return
    e.preventDefault()
    setGap(at(e))
  }
  const drop = (e: DragEvent) => {
    e.preventDefault()
    const id = e.dataTransfer.getData(STEP_MIME)
    const tool = e.dataTransfer.getData(TOOL_MIME)
    const at = gap ?? steps.length
    setGap(null)
    const from = steps.findIndex((s) => s.id === id)
    if (from >= 0) onReorder(id, finalIndex(from, at))
    else if (tool) onAdd(tool, at)
  }
  return { gap, setGap, lift, setLift, said, say, root, over, drop }
}
