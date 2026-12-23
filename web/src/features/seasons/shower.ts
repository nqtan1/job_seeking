import type { Scene } from './calendar'

/** The opening shower: a few dozen drawn shapes cross the page once, then the canvas is gone. */
const LENGTH = 9 // seconds, fade included
const FADE = 1.5

type Draw = (c: CanvasRenderingContext2D, s: number) => void
const TAU = Math.PI * 2

const dot: Draw = (c, s) => {
  c.beginPath()
  c.arc(0, 0, s * 0.35, 0, TAU)
  c.fill()
}
const flake: Draw = (c, s) => {
  c.lineWidth = Math.max(0.8, s * 0.09)
  c.beginPath()
  for (let i = 0; i < 6; i++) {
    c.rotate(TAU / 6)
    c.moveTo(0, 0)
    c.lineTo(0, s)
    c.moveTo(-s * 0.28, s * 0.88)
    c.lineTo(0, s * 0.6)
    c.lineTo(s * 0.28, s * 0.88)
  }
  c.stroke()
}
const petal: Draw = (c, s) => {
  c.beginPath()
  c.moveTo(0, s)
  c.bezierCurveTo(-s, s * 0.3, -s * 0.7, -s * 0.9, -s * 0.12, -s * 0.8)
  c.lineTo(0, -s * 0.58) // the notch of a blossom's petal
  c.lineTo(s * 0.12, -s * 0.8)
  c.bezierCurveTo(s * 0.7, -s * 0.9, s, s * 0.3, 0, s)
  c.fill()
}
const blossom: Draw = (c, s) => {
  for (let i = 0; i < 5; i++) {
    c.rotate(TAU / 5)
    c.beginPath()
    c.ellipse(0, s * 0.55, s * 0.36, s * 0.48, 0, 0, TAU)
    c.fill()
  }
  c.fillStyle = '#a8431f'
  c.beginPath()
  c.arc(0, 0, s * 0.18, 0, TAU)
  c.fill()
}
const leaf: Draw = (c, s) => {
  c.beginPath()
  c.moveTo(0, -s)
  c.quadraticCurveTo(s * 0.95, -s * 0.1, 0, s * 0.8)
  c.quadraticCurveTo(-s * 0.95, -s * 0.1, 0, -s)
  c.fill()
  c.lineWidth = Math.max(0.7, s * 0.08)
  c.beginPath()
  c.moveTo(0, -s * 0.2)
  c.lineTo(0, s * 1.25)
  c.stroke()
}
const seed: Draw = (c, s) => {
  c.lineWidth = 0.9
  c.beginPath()
  for (let i = -3; i <= 3; i++) {
    c.moveTo(0, 0)
    c.lineTo(Math.sin(i * 0.36) * s, -Math.cos(i * 0.36) * s)
  }
  c.moveTo(0, 0)
  c.lineTo(0, s * 1.1)
  c.stroke()
  c.beginPath()
  c.ellipse(0, s * 1.2, s * 0.09, s * 0.24, 0, 0, TAU)
  c.fill()
}
const lantern: Draw = (c, s) => {
  const glow = c.createRadialGradient(0, 0, 0, 0, 0, s * 2.2)
  glow.addColorStop(0, 'rgb(255 190 90 / 45%)')
  glow.addColorStop(1, 'rgb(255 190 90 / 0%)')
  const body = c.fillStyle
  c.fillStyle = glow
  c.fillRect(-s * 2.2, -s * 2.2, s * 4.4, s * 4.4)
  c.fillStyle = body
  c.beginPath()
  c.moveTo(-s * 0.55, s)
  c.bezierCurveTo(-s, 0, -s * 0.8, -s, 0, -s)
  c.bezierCurveTo(s * 0.8, -s, s, 0, s * 0.55, s)
  c.fill()
  c.fillStyle = '#ffe6a3'
  c.beginPath()
  c.ellipse(0, s * 0.72, s * 0.3, s * 0.24, 0, 0, TAU)
  c.fill()
}
const star: Draw = (c, s) => {
  c.beginPath()
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? s * 0.42 : s
    c.lineTo(Math.sin((i * TAU) / 10) * r, -Math.cos((i * TAU) / 10) * r)
  }
  c.fill()
}
const strip: Draw = (c, s) => c.fillRect(-s * 0.3, -s * 0.7, s * 0.6, s * 1.4)
const egg: Draw = (c, s) => {
  c.beginPath()
  c.moveTo(0, -s)
  c.bezierCurveTo(s * 0.7, -s, s * 1.05, s * 0.8, 0, s * 0.8)
  c.bezierCurveTo(-s * 1.05, s * 0.8, -s * 0.7, -s, 0, -s)
  c.fill()
}

/** What falls: shapes (a repeated one is more frequent), sizes in px, colours [light, dark]. */
type Mix = { shapes: Draw[]; size: [number, number]; colours: [string[], string[]]; up?: boolean }
const SNOW: Mix['colours'] = [
  ['#8fa9bd', '#a5bccb', '#7b98b0'],
  ['#e9f1f7', '#cfdde8', '#ffffff'],
]
const same = (...c: string[]): Mix['colours'] => [c, c]
const MIX: Record<Scene, Mix> = {
  winter: { shapes: [dot, dot, dot, flake], size: [5, 11], colours: SNOW },
  christmas: { shapes: [dot, dot, flake, flake], size: [5, 12], colours: SNOW },
  spring: { shapes: [petal], size: [5, 9], colours: same('#eba4b8', '#f3c1cd', '#dd86a0') },
  summer: {
    shapes: [seed],
    size: [9, 16],
    colours: [
      ['#8d7a4b', '#a08a52'],
      ['#e2d3a4', '#cdbb85'],
    ],
    up: true,
  },
  autumn: {
    shapes: [leaf],
    size: [7, 13],
    colours: same('#c8642b', '#d99632', '#a8452c', '#8d7a34'),
  },
  newyear: {
    shapes: [strip],
    size: [4, 8],
    colours: same('#d3a02f', '#b8402b', '#4d78c9', '#2c8f7b'),
  },
  tet: {
    shapes: [petal, petal, petal, blossom],
    size: [6, 11],
    colours: same('#e8718f', '#ee93a9', '#e0567b'),
  },
  easter: {
    shapes: [petal, petal, egg],
    size: [5, 9],
    colours: same('#e3a53b', '#7fb08a', '#d98aa5', '#7da3cf'),
  },
  midautumn: {
    shapes: [lantern],
    size: [9, 17],
    colours: same('#e07a35', '#d4562f', '#e39a3c'),
    up: true,
  },
}
const GOLD = '#d3a02f'
const MAI = '#e8b62c'

const between = (a: number, b: number) => a + Math.random() * (b - a)
const pick = <T>(list: readonly T[]) => list[Math.floor(Math.random() * list.length)]

function pieces(scene: Scene, w: number, h: number, dark: boolean) {
  const { shapes, size, colours, up } = MIX[scene]
  const count = Math.round(Math.min(56, Math.max(20, w / 24)) * (up ? 0.5 : 1))
  return Array.from({ length: count }, () => {
    const s = between(...size)
    const draw = scene === 'christmas' && Math.random() < 0.12 ? star : pick(shapes)
    const colour = draw === star ? GOLD : draw === blossom ? MAI : pick(colours[dark ? 1 : 0])
    return {
      draw,
      colour,
      s,
      x: between(-0.05, 1.05) * w,
      // big ones are near: they cross faster
      v: (h / between(5.2, 7)) * (0.7 + (0.5 * s) / size[1]),
      sway: between(10, 34),
      pace: between(0.7, 1.5),
      phase: between(0, TAU),
      spin: up ? 0 : between(-1.1, 1.1),
      delay: between(0, 4),
      up,
    }
  })
}

/** Slow, soft bursts, never a flash: about one a second (the limit is three, WCAG 2.3.1). */
function bursts(w: number, h: number) {
  return Array.from({ length: 6 }, (_, i) => ({
    at: 0.3 + i * 1.05,
    x: between(0.12, 0.88) * w,
    y: between(0.14, 0.42) * h,
    r: between(70, 130) * Math.min(1, w / 700 + 0.35),
    colour: MIX.newyear.colours[0][i % 4],
  }))
}

/** Plays `scene` on the canvas. `done` runs when it has ended by itself or by `fade`
 *  (a quick end); `stop` only cleans up. */
export function shower(canvas: HTMLCanvasElement, scene: Scene, done: () => void) {
  const c = canvas.getContext('2d')
  if (!c) {
    done()
    return { fade: () => {}, stop: () => {} }
  }
  let w = 0
  let h = 0
  const fit = () => {
    const ratio = Math.min(2, window.devicePixelRatio || 1)
    w = window.innerWidth
    h = window.innerHeight
    canvas.width = w * ratio
    canvas.height = h * ratio
    c.setTransform(ratio, 0, 0, ratio, 0, 0)
  }
  fit()
  window.addEventListener('resize', fit)
  const all = pieces(scene, w, h, document.documentElement.classList.contains('dark'))
  const sky = scene === 'newyear' ? bursts(w, h) : []
  let t = 0
  let end = LENGTH
  let before = performance.now()
  let frame = 0
  const stop = () => {
    cancelAnimationFrame(frame)
    window.removeEventListener('resize', fit)
  }
  const tick = (now: number) => {
    t += Math.min(0.05, (now - before) / 1000) // a hidden tab pauses it, never makes it jump
    before = now
    if (t >= end) {
      stop()
      return done()
    }
    c.clearRect(0, 0, w, h)
    const alpha = 0.85 * Math.min(1, (end - t) / Math.min(FADE, end))
    for (const b of sky) {
      const k = (t - b.at) / 1.9
      if (k <= 0 || k >= 1) continue
      const out = 1 - (1 - k) ** 3
      c.globalAlpha = alpha * (1 - k) * Math.min(1, k * 8)
      c.fillStyle = b.colour
      for (let i = 0; i < 40; i++) {
        const ring = i % 2 ? 1 : 0.62
        const a = (i * TAU) / 40
        const x = b.x + Math.cos(a) * b.r * out * ring
        const y = b.y + Math.sin(a) * b.r * out * ring + 26 * k * k
        c.beginPath()
        c.arc(x, y, 2.4 * (1 - k * 0.5), 0, TAU)
        c.fill()
      }
    }
    for (const p of all) {
      const age = t - p.delay
      if (age <= 0) continue
      const gone = age * p.v - 30
      if (gone > h + 40) continue
      c.save()
      c.globalAlpha = alpha
      c.translate(p.x + Math.sin(age * p.pace + p.phase) * p.sway, p.up ? h - gone : gone)
      c.rotate(p.spin * age + Math.sin(age * p.pace + p.phase) * 0.25)
      c.fillStyle = p.colour
      c.strokeStyle = p.colour
      p.draw(c, p.s)
      c.restore()
    }
    frame = requestAnimationFrame(tick)
  }
  frame = requestAnimationFrame(tick)
  return { fade: () => void (end = Math.min(end, t + 0.4)), stop }
}
