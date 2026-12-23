/** The edges of the page that snow and leaves can land on: cards, rules, fields. */
const COLUMN = 5 // px of a pile's columns
const DEEP = 5 // px, the highest a pile gets on an edge
const GROUND = 12 // and at the foot of the window
const MOST = 26
const WHERE = 'header [class*="border-"], main hr, main [class*="border"], main input, nav.fixed'

export type Surface = {
  el: Element
  left: number
  top: number
  width: number
  seen: boolean
  /** Snow, column by column. */
  pile: Float32Array
  deep: number
}

/** Is this edge really what one sees there? Not scrolled away, not under the masthead or a panel. */
function visible(el: Element, r: DOMRect) {
  if (r.top < 4 || r.top > window.innerHeight - 4) return false
  for (const f of [0.5, 0.15, 0.85]) {
    const hit = document.elementFromPoint(r.left + r.width * f, r.top + 1)
    if (hit && (el === hit || el.contains(hit))) return true
  }
  return false
}

/** The foot of the window is ground (a phone has its bar there instead). */
const FOOT = document.documentElement
const boxOf = (el: Element) =>
  el === FOOT
    ? new DOMRect(0, window.innerHeight, window.innerWidth, 0)
    : el.getBoundingClientRect()

const surface = (el: Element, r: DOMRect): Surface => ({
  el,
  left: r.left,
  top: r.top,
  width: r.width,
  seen: true,
  pile: new Float32Array(Math.ceil(r.width / COLUMN)),
  deep: el === FOOT ? GROUND : DEEP,
})

function place(s: Surface) {
  const r = boxOf(s.el)
  s.left = r.left
  s.top = r.top
  if (Math.abs(r.width - s.width) > COLUMN) {
    const old = s.pile
    s.pile = new Float32Array(Math.ceil(r.width / COLUMN))
    s.pile.set(old.subarray(0, s.pile.length))
  }
  s.width = r.width
  s.seen =
    s.el === FOOT
      ? r.width >= 768 && !document.querySelector('dialog[open]')
      : s.el.isConnected && visible(s.el, r)
}

/** Follow the page (scroll, resize): the piles stay on their edges. */
export const follow = (all: Surface[]) => all.forEach(place)

/** Look at the page again. Known edges keep their pile; what left the page is returned as `gone`. */
export function survey(known: Surface[]) {
  follow(known)
  const all = known.filter((s) => s.el.isConnected && s.width > 0)
  const gone = known.filter((s) => !all.includes(s))
  const have = new Set(all.map((s) => s.el))
  if (!have.has(FOOT)) all.push(surface(FOOT, boxOf(FOOT)))
  for (const el of document.querySelectorAll(WHERE)) {
    if (all.length >= MOST) break
    if (have.has(el)) continue
    const r = el.getBoundingClientRect()
    if (r.width < 90 || r.top < 0 || r.top > window.innerHeight) continue
    if (!(parseFloat(getComputedStyle(el).borderTopWidth) > 0)) continue
    // two lines of one double rule, a card and its first row: the upper edge is enough
    const twin = all.some(
      (s) => Math.abs(s.top - r.top) < 14 && s.left < r.right - 4 && r.left < s.left + s.width - 4,
    )
    if (twin || !visible(el, r)) continue
    all.push(surface(el, r))
  }
  return { all, gone }
}

/** The blocks on screen (cards, fields, frames): the weather stays behind them. */
export function blocks() {
  return [...document.querySelectorAll('main [class*="border"], main input, main textarea')].filter(
    (el) => {
      const r = el.getBoundingClientRect()
      if (r.width < 60 || r.height < 24 || r.bottom < 0 || r.top > window.innerHeight) return false
      const look = getComputedStyle(el)
      return parseFloat(look.borderTopWidth) > 0 && parseFloat(look.borderLeftWidth) > 0
    },
  )
}

/** A flake lands: its column grows, its neighbours a little less, so the pile stays round. */
export function land(s: Surface, x: number, size: number) {
  const c = Math.floor((x - s.left) / COLUMN)
  for (let i = -3; i <= 3; i++) {
    if (c + i < 0 || c + i >= s.pile.length) continue
    const edge = Math.min(1, (Math.min(c + i, s.pile.length - 1 - c - i) + 1) / 4)
    s.pile[c + i] = Math.min(s.deep * edge, s.pile[c + i] + size * 0.16 * (1 - Math.abs(i) / 4))
  }
}

/** Brush the pile around `x`: returns where snow came off, to fly as powder. */
export function brush(s: Surface, x: number, reach: number) {
  const from = Math.max(0, Math.floor((x - reach - s.left) / COLUMN))
  const to = Math.min(s.pile.length - 1, Math.floor((x + reach - s.left) / COLUMN))
  const off: number[] = []
  for (let c = from; c <= to; c++) {
    if (s.pile[c] > 0.8) off.push(s.left + (c + 0.5) * COLUMN)
    s.pile[c] *= 0.25
  }
  return off
}

export function drawPile(c: CanvasRenderingContext2D, s: Surface) {
  if (!s.seen || !s.pile.some((h) => h > 0.3)) return
  c.beginPath()
  c.moveTo(s.left, s.top)
  let px = s.left
  let py = s.top
  for (let i = 0; i < s.pile.length; i++) {
    const x = s.left + (i + 0.5) * COLUMN
    const y = s.top - s.pile[i]
    c.quadraticCurveTo(px, py, (px + x) / 2, (py + y) / 2)
    px = x
    py = y
  }
  c.lineTo(s.left + s.width, s.top)
  c.closePath()
  c.fill()
}
