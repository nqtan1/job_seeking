import type { ExtraProps } from 'react-markdown'

type Element = NonNullable<ExtraProps['node']>
type ElementContent = Element['children'][number]
type Root = { type: 'root'; children: ElementContent[] }

/** The answer blocks a model may write beside Markdown (ADR 0086; the prompt is `ai/blocks.py`).
 *  Everything here is a stranger's text: read field by field, or refused (null). */
export type Chart = {
  type: 'bar' | 'line'
  title: string
  unit: string
  labels: string[]
  series: { name: string; values: number[] }[]
}
export type Offer = { title: string; url: string; shop: string; price: string; note: string }

const MAX_POINTS = 40
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' ? (v as Record<string, unknown>) : {}
const str = (v: unknown, max = 200) =>
  typeof v === 'string' || typeof v === 'number' ? String(v).slice(0, max) : ''
const json = (body: string): unknown => {
  try {
    return JSON.parse(body)
  } catch {
    return null
  }
}

export function parseChart(body: string): Chart | null {
  const d = obj(json(body))
  const labels = Array.isArray(d.labels) ? d.labels.map((l) => str(l, 60)) : []
  const series = (Array.isArray(d.series) ? d.series : []).map((s) => ({
    name: str(obj(s).name, 60),
    values: obj(s).values as number[],
  }))
  const whole = series.every(
    ({ values }) =>
      Array.isArray(values) && values.length === labels.length && values.every(Number.isFinite),
  )
  if (!series.length || !whole || labels.length < 2 || labels.length > MAX_POINTS) return null
  return {
    type: d.type === 'line' ? 'line' : 'bar',
    title: str(d.title),
    unit: str(d.unit, 20),
    labels,
    series,
  }
}

export function parseOffers(body: string): Offer[] | null {
  const rows = json(body)
  if (!Array.isArray(rows)) return null
  const offers = rows.slice(0, 20).map((r) => {
    const o = obj(r)
    const url = str(o.url, 4000)
    return {
      title: str(o.title),
      url: body.includes(url) ? url : '', // not one hidden in an escape (see `links.ts`)
      shop: str(o.shop, 80),
      price: str(o.price, 60),
      note: str(o.note),
    }
  })
  return offers.length && offers.every((o) => o.title) ? offers : null
}

const cell = (v: string) => v.replace(/\s+/g, ' ').replaceAll('|', '/').trim()

/** An answer with its blocks as ordinary Markdown and without the screen's marks: what Copy gives. */
export const plainBlocks = (text: string) =>
  text
    .replace(
      /^```(verdict|chart|offers)[ \t]*\n([\s\S]*?)^```[ \t]*$/gm,
      (_, kind: string, body: string) => {
        if (kind === 'verdict') return `**${cell(body)}**`
        const chart = kind === 'chart' && parseChart(body)
        if (chart) {
          const rows = [
            ['', ...chart.series.map((s) => cell(s.name))],
            chart.series.map(() => '---').concat('---'),
            ...chart.labels.map((l, i) => [
              cell(l),
              ...chart.series.map((s) => `${s.values[i]} ${chart.unit}`.trim()),
            ]),
          ]
          return [`**${cell(chart.title)}**`, '', ...rows.map((r) => `| ${r.join(' | ')} |`)].join(
            '\n',
          )
        }
        const offers = kind === 'offers' && parseOffers(body)
        if (offers)
          return offers
            .map((o) => `- [${cell(o.title)}](${o.url}), ${o.shop}: ${o.price}`)
            .join('\n')
        return body.trim()
      },
    )
    .replace(/[ \t]*\[[?=]\]/g, '')

export const textOf = (node: Element | ElementContent | Root): string =>
  node.type === 'text'
    ? node.value
    : 'children' in node
      ? node.children.map((c) => textOf(c as ElementContent)).join('')
      : ''

const MARK = /(\[(?:\d{1,2}|=|\?)\])/

/** The steps of a `- [ ]` list that are still to do, as plain lines. */
export const stepsOf = (list: Element): string[] =>
  list.children.flatMap((li) => {
    if (li.type !== 'element' || li.tagName !== 'li') return []
    const ticked = JSON.stringify(li.children).includes('"checked":true')
    const line = textOf(li)
      .split(new RegExp(MARK, 'g'))
      .filter((p) => !MARK.test(p))
      .join('')
    const said = line.replace(/\s+/g, ' ').trim()
    return ticked || !said ? [] : [said]
  })

/** Marks ([2], [=], [?]) become `<mark data-n>` wherever they stand (table cells and bold text too,
 *  never in code or links), and each table cell learns its column's name, for narrow screens. */
export function answerTree() {
  return (tree: Root) => walk(tree)
}

function walk(node: Root | Element) {
  if ('tagName' in node) {
    if (['code', 'pre', 'a'].includes(node.tagName)) return
    if (node.tagName === 'table') nameCells(node)
  }
  node.children = (node.children as ElementContent[]).flatMap((c): ElementContent[] => {
    if (c.type === 'element') walk(c)
    if (c.type !== 'text' || !MARK.test(c.value)) return [c]
    const tight = c.value.replace(/ +(?=\[\d{1,2}\])/g, '') // a source mark hugs its claim
    return tight
      .split(MARK)
      .filter(Boolean)
      .map((part) =>
        MARK.test(part)
          ? {
              type: 'element',
              tagName: 'mark',
              properties: { dataN: part.slice(1, -1) },
              children: [{ type: 'text', value: part }],
            }
          : { type: 'text', value: part },
      )
  })
}

function nameCells(table: Element) {
  const rows: Element[] = []
  const find = (n: Element) => {
    if (n.tagName === 'tr') rows.push(n)
    else n.children.forEach((c) => c.type === 'element' && find(c))
  }
  find(table)
  const cells = (r: Element) => r.children.filter((c) => c.type === 'element')
  const names = rows.length ? cells(rows[0]).map(textOf) : []
  rows.slice(1).forEach((r) =>
    cells(r).forEach((c, i) => {
      c.properties.dataLabel = names[i] ?? ''
    }),
  )
}
