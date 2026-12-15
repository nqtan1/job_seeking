import { boxStyle } from './fit'
import type { PageBox } from './types'

/** The boxes of a cited quote, drawn over one page in the mark colour. */
export function HighlightLayer({
  boxes,
  width,
  height,
}: {
  boxes: PageBox[]
  width: number
  height: number
}) {
  return (
    <>
      {boxes.map((b, i) => (
        <span
          key={i}
          data-highlight
          aria-hidden
          className="pointer-events-none absolute rounded-sm bg-mark/70 mix-blend-multiply"
          style={boxStyle(b, width, height)}
        />
      ))}
    </>
  )
}
