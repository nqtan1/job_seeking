import type { Scene } from './calendar'
import { MIX, TAU, thing, type Draw } from './shapes'
import { blocks, brush, drawPile, follow, land, survey, type Surface } from './surfaces'

/** The living part of a season, in the background, behind every block of the page: things fall (or rise), the pointer pushes them, they settle on the
 *  page's edges, can be brushed off, and a click on empty paper throws a handful more.
 *  It never takes a click, clears at once when the person types, and stops drawing at rest. */
const OPENING = 15 // seconds of weather when a page opens
const PLAY = 8 // and after each move of the pointer
const REACH = 120 // px around the pointer
const SETTLED = 40 // resting leaves and petals, all edges together
const SNOWY: Scene[] = ['winter', 'christmas']

type Bit = {
  draw: Draw
  colour: string
  s: number
  x: number
  y: number
  vx: number
  vy: number
  turn: number
  spin: number
  fall: number
  phase: number
  /** Near ones pass in front of the page and never land on its edges, only on the ground. */
  near: boolean
  /** Seconds left (a puff of powder), or for ever. */
  life: number
  /** The edge it rests on, and where along it. */
  on?: Surface
  along?: number
}
type Burst = { x: number; y: number; r: number; age: number; colour: string }

const between = (a: number, b: number) => a + Math.random() * (b - a)
const CONTROL = 'a,button,input,textarea,select,label,summary,dialog,[role],[contenteditable]'

export class Weather {
  private c: CanvasRenderingContext2D | null
  private w = 0
  private h = 0
  private t = 0
  private last = 0
  private frame = 0
  private awake = OPENING
  private hush = false
  /** The person resizes two columns or the window: the sky is empty until they have finished. */
  private held = false
  private sizing = 0
  private alpha = 1
  private owed = 0
  private looked = -1
  private moved = false
  private shot = -1
  private bits: Bit[] = []
  private rest: Bit[] = []
  private bursts: Burst[] = []
  private edges: Surface[] = []
  private walls: Element[] = []
  private hand = { x: -999, y: -999, vx: 0, vy: 0, at: 0 }
  private wind = 0
  private off = new AbortController()

  private canvas: HTMLCanvasElement
  private scene: Scene

  constructor(canvas: HTMLCanvasElement, scene: Scene) {
    this.canvas = canvas
    this.scene = scene
    this.c = canvas.getContext('2d')
    if (!this.c) return
    this.fit()
    const on = { signal: this.off.signal, passive: true, capture: true }
    window.addEventListener('resize', this.resized, on)
    window.addEventListener('scroll', this.scrolled, on)
    window.addEventListener('pointermove', this.move, on)
    window.addEventListener('pointerdown', this.press, on)
    window.addEventListener('keydown', this.type, on)
    window.addEventListener('pointerup', this.letGo, on)
    window.addEventListener('pointercancel', this.letGo, on)
    // half of the sky is already on its way, so something happens at once
    for (let i = 0; i < this.most * 0.6; i++)
      this.add(this.up ? this.h + this.h * Math.random() : this.h * (0.75 * Math.random() - 0.5))
    this.wake()
  }

  stop() {
    this.off.abort()
    clearTimeout(this.sizing)
    cancelAnimationFrame(this.frame)
    this.frame = 0
  }

  private get up() {
    return !!MIX[this.scene].up
  }
  private get most() {
    return Math.min(48, Math.max(14, (this.w * this.h) / 28000)) * (this.up ? 0.4 : 1)
  }

  private fit = () => {
    const ratio = Math.min(2, window.devicePixelRatio || 1)
    this.w = window.innerWidth
    this.h = window.innerHeight
    this.canvas.width = this.w * ratio
    this.canvas.height = this.h * ratio
    this.c?.setTransform(ratio, 0, 0, ratio, 0, 0)
    this.scrolled()
  }

  /** A window sends no "finished": it is when nothing has come for a moment. */
  private resized = () => {
    this.hold()
    clearTimeout(this.sizing)
    this.sizing = window.setTimeout(() => {
      this.held = false
      this.fit()
    }, 150)
  }

  private hold() {
    this.held = true
    this.c?.clearRect(0, 0, this.w, this.h)
  }

  private scrolled = () => {
    this.moved = true
    this.wake()
  }

  private move = (e: PointerEvent) => {
    if (this.held) return
    const p = this.hand
    const dt = Math.max(8, e.timeStamp - p.at) / 1000
    if (dt < 0.2) {
      const cap = (v: number) => Math.max(-1600, Math.min(1600, v))
      p.vx = p.vx * 0.5 + cap((e.clientX - p.x) / dt) * 0.5
      p.vy = p.vy * 0.5 + cap((e.clientY - p.y) / dt) * 0.5
      this.sweep(p.x, p.y, e.clientX, e.clientY)
    }
    p.x = e.clientX
    p.y = e.clientY
    p.at = e.timeStamp
    this.hush = false
    this.awake = Math.max(this.awake, this.t + PLAY)
    this.wake()
  }

  /** Someone writes: the air clears at once, what has settled stays where it is. */
  private type = () => {
    this.hush = true
    this.wake()
  }

  private letGo = () => {
    if (!this.held) return
    this.held = false
    this.scrolled()
  }

  private press = (e: PointerEvent) => {
    // asking where the edges are while the columns change makes the browser lay the page out each time
    if (e.target instanceof Element && e.target.closest('[role=separator]')) return this.hold()
    if (e.target instanceof Element && e.target.closest(CONTROL)) return
    this.hush = false
    this.awake = Math.max(this.awake, this.t + PLAY)
    if (this.scene === 'newyear') this.firework(e.clientX, e.clientY)
    const many = this.scene === 'midautumn' ? 1 : this.up ? 4 : 7
    for (let i = 0; i < many; i++) {
      const a = Math.random() * TAU
      const v = between(40, 200)
      this.add(e.clientY, e.clientX, Math.cos(a) * v, Math.sin(a) * v - 90)
    }
    this.wake()
  }

  /** At most three a second, whoever asks (WCAG 2.3.1). */
  private firework(x: number, y: number) {
    if (this.t - this.shot < 0.36) return
    this.shot = this.t
    const colours = MIX.newyear.colours[0]
    this.bursts.push({
      x,
      y,
      age: 0,
      r: between(70, 140),
      colour: colours[Math.floor(Math.random() * colours.length)],
    })
  }

  private add(y: number, x = between(-0.05, 1.05) * this.w, vx = 0, vy?: number) {
    const dark = document.documentElement.classList.contains('dark')
    const it = thing(this.scene, dark)
    const fall = (this.up ? -1 : 1) * between(48, 78) * (0.6 + it.s / MIX[this.scene].size[1])
    this.bits.push({
      ...it,
      x,
      y,
      vx,
      vy: vy ?? fall,
      fall,
      turn: this.up ? 0 : between(0, TAU),
      spin: this.up ? 0 : between(-1.2, 1.2),
      phase: between(0, TAU),
      near: Math.random() < 0.4,
      life: Infinity,
    })
  }

  /** The pointer passes over an edge: snow comes off as powder, leaves and petals fly up again. */
  private sweep(x0: number, y0: number, x1: number, y1: number) {
    const p = this.hand
    for (const s of this.edges) {
      if (!s.seen || Math.max(y0, y1) < s.top - 22 || Math.min(y0, y1) > s.top + 12) continue
      const reach = 12 + Math.abs(x1 - x0) / 2
      for (const x of brush(s, (x0 + x1) / 2, reach)) {
        this.add(s.top - 5, x, p.vx * 0.22 + between(-50, 50), -between(30, 130))
        const b = this.bits[this.bits.length - 1]
        b.s = between(2.5, 5.5)
        b.life = between(0.8, 1.8)
      }
    }
    this.rest = this.rest.filter((b) => {
      const near =
        Math.min(Math.abs(b.x - x1), Math.abs(b.x - (x0 + x1) / 2)) < 26 && Math.abs(b.y - y1) < 24
      if (near) this.release(b, p.vx * 0.3 + between(-60, 60), -between(60, 190))
      return !near
    })
  }

  private release(b: Bit, vx: number, vy: number) {
    this.bits.push({ ...b, on: undefined, vx, vy, spin: between(-3, 3) })
  }

  private wake() {
    if (this.frame || !this.c || this.held) return
    this.last = performance.now()
    this.frame = requestAnimationFrame(this.tick)
  }

  private tick = (now: number) => {
    this.frame = 0
    if (this.held) return
    const dt = Math.min(0.05, (now - this.last) / 1000) // a hidden tab pauses it, never makes it jump
    this.last = now
    this.t += dt
    this.look()
    this.spawn(dt)
    this.step(dt)
    this.paint()
    const busy = this.bits.length || this.bursts.length || this.t < this.awake
    this.frame = busy && !(this.hush && this.alpha === 0) ? requestAnimationFrame(this.tick) : 0
  }

  /** The page moves under the weather: follow it, and once a second look for new edges. */
  private look() {
    if (this.t - this.looked > 1 || this.looked < 0) {
      this.looked = this.t
      const { all, gone } = survey(this.edges)
      this.edges = all
      this.walls = blocks()
      // the page changed: what lay on it falls
      this.rest = this.rest.filter((b) => {
        const lost = gone.includes(b.on!)
        if (lost) this.release(b, between(-30, 30), 0)
        return !lost
      })
    } else if (this.moved) follow(this.edges)
    this.moved = false
    for (const b of this.rest) {
      b.x = b.on!.left + b.along!
      b.y = b.on!.top - b.s * 0.45
    }
  }

  private spawn(dt: number) {
    if (this.hush || this.t > this.awake) return
    this.owed += (this.most / 9) * dt
    for (; this.owed > 1; this.owed--)
      if (this.bits.length < this.most) this.add(this.up ? this.h + 24 : -24)
    if (this.scene === 'newyear' && this.t < 10 && this.t - this.shot > 2.4)
      this.firework(between(0.1, 0.9) * this.w, between(0.12, 0.5) * this.h)
  }

  private step(dt: number) {
    const p = this.hand
    this.wind += (p.vx * 0.07 - this.wind) * Math.min(1, dt * 2)
    this.alpha = this.hush ? Math.max(0, this.alpha - dt * 3) : Math.min(1, this.alpha + dt * 2)
    if (this.hush && this.alpha === 0) this.bits = []
    this.bits = this.bits.filter((b) => {
      const dx = b.x - p.x
      const dy = b.y - p.y
      const d = Math.hypot(dx, dy)
      if (d < REACH) {
        const k = (1 - d / REACH) ** 2 * dt
        b.vx += (p.vx * 9 + (dx / (d + 1)) * 900 - dy * 5) * k // carried, pushed away, swirled
        b.vy += (p.vy * 9 + (dy / (d + 1)) * 900 + dx * 5) * k
        b.spin += p.vx * 0.02 * k
      }
      const ease = Math.min(1, dt * 1.7)
      b.vx += (Math.sin(this.t * 1.1 + b.phase) * 26 + this.wind - b.vx) * ease
      b.vy += (b.fall - b.vy) * ease
      const y0 = b.y
      b.x += b.vx * dt
      b.y += b.vy * dt
      b.turn += b.spin * dt
      b.life -= dt
      if (b.life <= 0 || b.x < -80 || b.x > this.w + 80) return false
      if (this.up ? b.y < -40 : b.y > this.h + 40) return false
      return this.up || b.vy <= 0 || !this.settle(b, y0)
    })
    const slow = Math.exp(-dt * 7)
    p.vx *= slow
    p.vy *= slow
    this.bursts = this.bursts.filter((b) => (b.age += dt / 1.8) < 1)
  }

  /** Crossing an edge from above, most things stay on it; the others pass behind. */
  private settle(b: Bit, y0: number) {
    for (const s of this.edges) {
      if (!s.seen || y0 >= s.top || b.y < s.top || b.x < s.left + 3 || b.x > s.left + s.width - 3)
        continue
      if (s.top < this.h && (b.near || Math.random() < 0.72)) continue
      if (SNOWY.includes(this.scene)) {
        land(s, b.x, b.s)
        return true
      }
      if (this.rest.length >= SETTLED) return false
      this.rest.push({ ...b, on: s, along: b.x - s.left, y: s.top - b.s * 0.45 })
      return true
    }
    return false
  }

  private paint() {
    const c = this.c!
    c.clearRect(0, 0, this.w, this.h)
    c.globalAlpha = 0.96
    if (SNOWY.includes(this.scene)) {
      const css = getComputedStyle(this.canvas)
      c.fillStyle = css.getPropertyValue('--season-snow')
      for (const s of this.edges) drawPile(c, s)
    }
    for (const b of this.rest) if (b.on!.seen) this.put(b, 0.6)
    for (const b of this.bits) this.put(b, 0.6 * this.alpha * Math.min(1, b.life * 2))
    for (const b of this.bursts) this.spark(b)
    // cards are half transparent: what passes behind one must not show through its text
    for (const el of this.walls) {
      const r = el.getBoundingClientRect()
      c.clearRect(r.left, r.top, r.width, r.height)
    }
  }

  private put(b: Bit, alpha: number) {
    const c = this.c!
    c.save()
    c.globalAlpha = alpha
    c.translate(b.x, b.y)
    c.rotate(b.turn + (this.up ? Math.max(-0.7, Math.min(0.7, b.vx / 160)) : 0))
    c.fillStyle = b.colour
    c.strokeStyle = b.colour
    b.draw(c, b.s)
    c.restore()
  }

  private spark(b: Burst) {
    const c = this.c!
    const out = 1 - (1 - b.age) ** 3
    c.globalAlpha = 0.6 * this.alpha * (1 - b.age) * Math.min(1, b.age * 8)
    c.fillStyle = b.colour
    for (let i = 0; i < 44; i++) {
      const r = b.r * out * (i % 2 ? 1 : 0.6)
      const a = (i * TAU) / 44
      c.beginPath()
      c.arc(
        b.x + Math.cos(a) * r,
        b.y + Math.sin(a) * r + 30 * b.age ** 2,
        2.6 * (1 - b.age * 0.5),
        0,
        TAU,
      )
      c.fill()
    }
  }
}
