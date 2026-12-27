/** What is said for the things that can only be looked at. */
export type Says = { table: string; math: string; formula: string }

const FIRST = 200
const NEXT = 500

const stop = (s: string) => (/[.!?…:;。][")»”’]*$/.test(s) ? s : `${s}.`)

/** Fences out (a verdict is said), then display maths and tables become a sentence. */
function blocks(text: string, says: Says): string[] {
  const lines = text
    .replace(/^ *```verdict[ \t]*\n([\s\S]*?)^ *```[ \t]*$/gm, '\n$1\n')
    .replace(/^ *(```|~~~)[\s\S]*?(^ *\1[ \t]*$|(?![\s\S]))/gm, '\n')
    .replace(/\$\$[\s\S]*?\$\$/g, `\n\n${says.math}\n\n`)
    .split('\n')
  const out: string[] = []
  const rule = /^\s*\|?[ \t]*:?-+:?[ \t]*(\|[ \t:-]*)+$/
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].includes('|') && rule.test(lines[i + 1] ?? '')) {
      out.push('', says.table, '')
      while (lines[i + 1]?.includes('|')) i++
    } else out.push(lines[i])
  }
  return out
}

/** The words of one line, without Markdown signs, marks, images and bare addresses. */
const words = (line: string, says: Says) =>
  line
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[((?:[^[\]]|\[[^\]]*\])*)\]\((?:[^()]|\([^()]*\))*\)/g, '$1')
    .replace(/[ \t]*\[(?:\d{1,2}|=|\?)\]/g, '')
    .replace(/<?\b(?:https?:\/\/|www\.)[^\s<>)]*[^\s<>).,;:!?]>?/g, '')
    .replace(/\$(?!\s)(?:[^$\n]*?[^\s$])\$(?!\d)/g, says.formula)
    .replace(/`|\*+|~~|(?<![\p{L}\p{N}])_+|_+(?![\p{L}\p{N}])/gu, '')
    .replace(/\(\s*\)/g, '')
    .replace(/\s+/g, ' ')
    .replace(/ +([.,])/g, '$1')
    .trim()

/** Headings, list items and paragraphs end with a stop, so they do not run together. */
function flatten(text: string, says: Says): string {
  const said: string[] = []
  let open = '' // the paragraph being read
  const end = () => {
    if (/[\p{L}\p{N}]/u.test(open)) said.push(stop(open))
    open = ''
  }
  for (const raw of blocks(text, says)) {
    const line = raw.replace(/^\s*(>\s*)+/, '')
    const mark = /^\s*(#{1,6}\s+|[-*+]\s+(\[[ xX]\]\s+)?|\d{1,3}[.)]\s+)/.exec(line)
    const rest = words(mark ? line.slice(mark[0].length) : line, says)
    if (mark || !rest || /^[-*_\s]+$/.test(line)) end()
    if (rest) open = open ? `${open} ${rest}` : rest
    if (mark) end()
  }
  end()
  return said.join(' ')
}

const ABBREVIATION =
  /(?:^|[\s(])(?:\p{Lu}|Mme|Mr|Mrs|Ms|Dr|Prof|St|Ste|e\.g|i\.e|vs|cf|p\.ex|TP|ThS|TS|GS)\.$/u

function sentences(text: string): string[] {
  const out: string[] = []
  for (const part of text.split(/(?<=[.!?…。][")»”’]?)\s+(?![!?»])/)) {
    const last = out.at(-1)
    if (last && ABBREVIATION.test(last)) out[out.length - 1] = `${last} ${part}`
    else if (part) out.push(part)
  }
  return out
}

/** Where to cut a sentence longer than `limit`: after a comma, else at a space, else anywhere. */
function breakAt(s: string, limit: number) {
  const head = s.slice(0, limit + 1)
  const comma = Math.max(...[', ', '; ', ': '].map((c) => head.lastIndexOf(c)))
  if (comma > limit / 2) return comma + 1
  const space = head.lastIndexOf(' ')
  return space > 0 ? space : limit
}

/** An answer's Markdown as the pieces to say: the first short, so sound starts fast. */
export function speakable(markdown: string, says: Says): string[] {
  const pieces: string[] = []
  let now = ''
  const limit = () => (pieces.length ? NEXT : FIRST)
  for (let s of sentences(flatten(markdown, says))) {
    if (now && now.length + 1 + s.length > limit()) {
      pieces.push(now)
      now = ''
    }
    while (!now && s.length > limit()) {
      const at = breakAt(s, limit())
      pieces.push(s.slice(0, at).trim())
      s = s.slice(at).trim()
    }
    now = now ? `${now} ${s}` : s
  }
  if (now) pieces.push(now)
  return pieces
}

/** Where a reply still being written may be cut to be said now: after its last whole sentence or
 *  paragraph, never inside a code block, a formula or a table. 0: nothing yet. */
export function sayable(text: string): number {
  const ends = [...text.matchAll(/[.!?…。]["')»”*]*(?=\s)|\n\s*\n/g)].map(
    (m) => m.index + m[0].length,
  )
  const whole = (head: string) =>
    (head.match(/^ *(```|~~~)/gm)?.length ?? 0) % 2 === 0 &&
    (head.match(/\$\$/g)?.length ?? 0) % 2 === 0 &&
    !head.slice(head.lastIndexOf('\n') + 1).includes('|') &&
    !ABBREVIATION.test(head) &&
    !/(^|\n)\s*\d{1,3}\.$/.test(head)
  return ends.findLast((end) => whole(text.slice(0, end))) ?? 0
}

/** A reply said while it is written. */
export class Telling {
  private text = ''
  private over = false
  private wake = () => {}

  add(words: string) {
    this.text += words
    this.wake()
  }
  end() {
    this.over = true
    this.wake()
  }
  /** All that can be said each time the voice is ready for more: few, long pieces sound best. */
  async *pieces(says: Says) {
    for (;;) {
      const to = this.over ? this.text.length : sayable(this.text)
      const now = this.text.slice(0, to)
      this.text = this.text.slice(to)
      yield* speakable(now, says)
      if (this.over && !this.text) return
      if (!to) await new Promise<void>((done) => (this.wake = done))
    }
  }
}
