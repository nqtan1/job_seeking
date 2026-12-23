import type { Scene } from './calendar'

/** What flies in each scene: drawings around (0, 0), `s` px from the centre to the edge. */
export type Draw = (c: CanvasRenderingContext2D, s: number) => void
export const TAU = Math.PI * 2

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
export const MIX: Record<Scene, Mix> = {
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

/** One thing of the scene: what to draw, its colour and its size. */
export function thing(scene: Scene, dark: boolean) {
  const { shapes, size, colours } = MIX[scene]
  const draw = scene === 'christmas' && Math.random() < 0.08 ? star : pick(shapes)
  const colour = draw === star ? GOLD : draw === blossom ? MAI : pick(colours[dark ? 1 : 0])
  return { draw, colour, s: between(...size) }
}
