import { speakable } from '@/features/voice/speakable'
import { wav } from '@/features/voice/recorder'

const says = { table: 'A table.', math: 'A formula.', formula: 'a formula' }
const said = (markdown: string) => speakable(markdown, says).join(' | ')

test('an answer is said without its signs, sources, addresses and blocks', () => {
  const cases: [string, string][] = [
    ['**Acme** hires [1] now [=] and *soon* [?].', 'Acme hires now and soon.'],
    ['See [the offer](https://x.fr/a_(1)) or https://x.fr/b.', 'See the offer or.'],
    [
      '![logo](https://x.fr/i.png) Hello <https://x.fr> `code` snake_case',
      'Hello code snake_case.',
    ],
    [
      'Before\n```js\nalert(1)\n```\n```chart\n{"a":1}\n```\n```offers\n[]\n```\nAfter',
      'Before. After.',
    ],
    ['```verdict\n**Apply** today\n```\nWhy', 'Apply today. Why.'],
    ['Cut\n```py\nprint(', 'Cut.'],
    ['## Plan\n- [ ] Write\n- [x] Send!\n1. Call\n> Note\n---', 'Plan. Write. Send! Call. Note.'],
    ['Pay:\n\n| a | b |\n|---|:-:|\n| 1 | 2 |\n\nDone', 'Pay: A table. Done.'],
    [
      'We have\n\n$$\nx^2\n$$\n\nwith $a+b$ for $5 and $10',
      'We have. A formula. with a formula for $5 and $10.',
    ],
    ['', ''],
  ]
  for (const [markdown, out] of cases) expect(said(markdown), markdown).toBe(out)
})

test('pieces: short first, cut at sentence ends, never over the limit', () => {
  const vi = 'Đây là câu tiếng Việt về công việc của bạn. '.repeat(20)
  const [first, ...rest] = speakable(vi, says)
  expect(first.length).toBeLessThanOrEqual(200)
  expect(first).toMatch(/bạn\.$/)
  for (const p of rest) expect(p.length).toBeLessThanOrEqual(500)
  expect([first, ...rest].join(' ')).toBe(vi.trim())

  const fr = `${'mot '.repeat(45)}chez M. Dupont, e.g. 3.5 ans. Voulez-vous postuler ? Oui !`
  const cut = speakable(fr, says)
  expect(cut.join(' ')).toBe(fr)
  expect(cut.join('|')).not.toMatch(/(M\.|e\.g\.|3\.)\|/)

  for (const long of ['a'.repeat(3000), 'word '.repeat(600).trim()]) {
    const pieces = speakable(long, says)
    expect(pieces[0].length).toBeLessThanOrEqual(201)
    expect(Math.max(...pieces.map((p) => p.length))).toBeLessThanOrEqual(501)
    expect(pieces.join('').replace(/[ .]/g, '')).toBe(long.replaceAll(' ', ''))
  }
})

test('WAV: a 16 kHz mono 16-bit header, then the samples', async () => {
  const blob = wav(new Float32Array([0, 1, -1, 2]))
  expect(blob.size).toBe(44 + 8)
  const view = new DataView(await blob.arrayBuffer())
  const tag = (at: number) => String.fromCharCode(...[0, 1, 2, 3].map((i) => view.getUint8(at + i)))
  expect([tag(0), tag(8), tag(36)]).toEqual(['RIFF', 'WAVE', 'data'])
  expect([view.getUint32(4, true), view.getUint32(40, true)]).toEqual([44, 8])
  expect([view.getUint16(22, true), view.getUint32(24, true), view.getUint16(34, true)]).toEqual([
    1, 16000, 16,
  ])
  expect([view.getInt16(46, true), view.getInt16(50, true)]).toEqual([32767, 32767])
})
