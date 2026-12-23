// Daybook rule: colours and font names live only in src/styles/tokens.css.
// Fails (exit 1) when a hex colour or a Daybook font name appears in another source file.
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const SRC = join(import.meta.dirname, '..', 'src')
const HEX = /#[0-9a-fA-F]{8}\b|#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b(?![\w-])/
const FONT = /Instrument Serif|Source Serif|['"]Inter\b/
// Older code predating the tokens (its own palettes); a card that touches one moves its colours to tokens.css.
const LEGACY = [
  'features/helpers/Avatar.tsx',
  'features/helpers/Canvas.tsx',
  'features/helpers/avatar.ts',
]
// Drawings (Pip, avatars, the masthead's seasons) are illustrations with their own palettes, not interface colours.
const DRAWINGS = [
  'components/agent/AgentAvatar.tsx',
  'components/agent/lib.ts',
  'features/seasons/Vignette.tsx',
  'features/seasons/shapes.ts',
]
const SKIP = ['styles/tokens.css', 'lib/api/schema.d.ts', ...LEGACY, ...DRAWINGS]

function* files(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) yield* files(p)
    else if (/\.(tsx?|css)$/.test(e.name)) yield p
  }
}

/** Offending `file:line` entries under `root` (a test points it at a scratch directory). */
export function findViolations(root = SRC) {
  const bad = []
  for (const f of files(root)) {
    const rel = relative(root, f).split(sep).join('/')
    if (SKIP.includes(rel)) continue
    readFileSync(f, 'utf8')
      .split('\n')
      .forEach((line, i) => {
        if (HEX.test(line) || FONT.test(line)) bad.push(`${rel}:${i + 1}`)
      })
  }
  return bad
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const bad = findViolations()
  if (bad.length) {
    process.stderr.write(
      `Colours and fonts belong in src/styles/tokens.css. Found in:\n${bad.join('\n')}\n`,
    )
    process.exit(1)
  }
}
