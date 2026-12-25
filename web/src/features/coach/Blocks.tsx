import { ExternalLink, ListPlus } from 'lucide-react'
import { useState } from 'react'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Button } from '@/components/ui/button'
import { useAddTodo } from '@/features/today/todos'
import { useI18n, useT } from '@/i18n'
import { safeLink } from '@/lib/links'
import type { Chart, Offer } from './blocks'

const INK = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)']
const CELL = 'border border-rule px-2 py-1'

/** Figures the assistant found or worked out: bars for gaps, lines over time, and always the
 *  numbers in a table one click away. */
export function ChartBlock({ chart }: { chart: Chart }) {
  const { t, locale } = useI18n()
  const { series, labels, title, unit, type } = chart
  const say = (v: number) => `${new Intl.NumberFormat(locale).format(v)}${unit && ` ${unit}`}`
  // more than three series cannot be told apart by colour: the table alone
  const drawn = series.length <= INK.length
  const table = (
    <div className="overflow-x-auto">
      <table className="t-ui tabular-nums">
        <caption className="sr-only">{title}</caption>
        <thead>
          <tr>
            <td className={CELL} />
            {series.map((s, i) => (
              <th key={i} scope="col" className={`${CELL} text-left`}>
                {s.name || title}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {labels.map((l, i) => (
            <tr key={i}>
              <th scope="row" className={`${CELL} text-left font-normal`}>
                {l}
              </th>
              {series.map((s, k) => (
                <td key={k} className={CELL}>
                  {say(s.values[i])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
  return (
    <figure className="my-4 space-y-3 border-y border-rule py-3">
      <figcaption className="t-ui font-semibold text-ink">{title}</figcaption>
      {drawn && series.length > 1 && (
        <ul className="t-ui flex flex-wrap gap-x-4 gap-y-1 text-soft">
          {series.map((s, i) => (
            <li key={i} className="inline-flex items-center gap-1.5">
              <span aria-hidden className="size-2.5 rounded-xs" style={{ background: INK[i] }} />
              {s.name}
            </li>
          ))}
        </ul>
      )}
      {drawn &&
        (type === 'line' ? <Lines chart={chart} say={say} /> : <Bars chart={chart} say={say} />)}
      {drawn ? (
        <details className="t-ui text-soft">
          <summary className="cursor-pointer py-1 focus-visible:outline-2 focus-visible:outline-vermilion">
            {t('coach.block.numbers')}
          </summary>
          <div className="pt-2">{table}</div>
        </details>
      ) : (
        table
      )}
    </figure>
  )
}

type Drawn = { chart: Chart; say: (v: number) => string }

/** One row per label, its value at the end of the bar. Below zero, bars grow to the left. */
function Bars({ chart: { labels, series }, say }: Drawn) {
  const all = series.flatMap((s) => s.values)
  const low = Math.min(0, ...all)
  const span = Math.max(0, ...all) - low || 1
  const zero = (-low / span) * 100
  return (
    <ul className="t-ui space-y-2.5">
      {labels.map((label, i) => (
        <li key={i} className="grid grid-cols-[minmax(4rem,28%)_1fr] items-center gap-3">
          <span className="break-words text-soft">{label}</span>
          <span className="space-y-0.5">
            {series.map((s, k) => {
              const v = s.values[i]
              const wide = (Math.abs(v) / span) * 100
              return (
                <span
                  key={k}
                  className="flex items-center gap-2"
                  title={s.name && `${s.name}: ${say(v)}`}
                >
                  <span aria-hidden className="relative h-3.5 min-w-0 flex-1">
                    <span
                      className={`absolute inset-y-0 ${v < 0 ? 'rounded-l' : 'rounded-r'}`}
                      style={{
                        background: INK[k],
                        width: `${wide}%`,
                        left: `${v < 0 ? zero - wide : zero}%`,
                      }}
                    />
                  </span>
                  <span className="w-24 shrink-0 text-ink tabular-nums">
                    {series.length > 1 && <span className="sr-only">{s.name} </span>}
                    {say(v)}
                  </span>
                </span>
              )
            })}
          </span>
        </li>
      ))}
    </ul>
  )
}

const W = 600
const H = 200

/** Lines over time: hover, touch or arrow keys read every series at one label. */
function Lines({ chart, say }: Drawn) {
  const { labels, series, title } = chart
  const t = useT()
  const [at, setAt] = useState(labels.length - 1)
  const all = series.flatMap((s) => s.values)
  const low = Math.min(...all)
  const high = Math.max(...all)
  const pad = (high - low || Math.abs(high) || 1) * 0.12
  const x = (i: number) => 8 + (i / (labels.length - 1)) * (W - 16)
  const y = (v: number) => H - 8 - ((v - low + pad) / (high - low + 2 * pad)) * (H - 16)
  const read = (e: React.PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    const i = Math.round(((e.clientX - box.left) / box.width) * (labels.length - 1))
    setAt(Math.min(labels.length - 1, Math.max(0, i)))
  }
  return (
    <div className="space-y-1">
      <Readout chart={chart} say={say} at={at} />
      <div className="relative">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          className="h-44 w-full touch-pan-y"
          aria-hidden
          onPointerMove={read}
          onPointerDown={read}
        >
          {[low, (low + high) / 2, high].map((v, i) => (
            <line
              key={i}
              x1={0}
              x2={W}
              y1={y(v)}
              y2={y(v)}
              stroke="var(--rule)"
              vectorEffect="non-scaling-stroke"
            />
          ))}
          <line
            x1={x(at)}
            x2={x(at)}
            y1={0}
            y2={H}
            stroke="var(--soft)"
            vectorEffect="non-scaling-stroke"
          />
          {series.map((s, i) => (
            <polyline
              key={i}
              points={s.values.map((v, k) => `${x(k)},${y(v)}`).join(' ')}
              fill="none"
              stroke={INK[i]}
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </svg>
        {/* the axis need not start at zero: its ends say what they are */}
        {[high, ...(low < high ? [low] : [])].map((v, i) => (
          <span
            key={i}
            aria-hidden
            className="t-ui pointer-events-none absolute left-0 bg-paper/80 pr-1 text-[11px] text-soft tabular-nums"
            style={{ top: `${(y(v) / H) * 100}%`, transform: i ? 'none' : 'translateY(-100%)' }}
          >
            {say(v)}
          </span>
        ))}
        {series.map((s, i) => (
          <span
            key={i}
            aria-hidden
            className="pointer-events-none absolute size-2.5 -translate-1/2 rounded-full ring-2 ring-paper"
            style={{
              background: INK[i],
              left: `${(x(at) / W) * 100}%`,
              top: `${(y(s.values[at]) / H) * 100}%`,
            }}
          />
        ))}
      </div>
      <input
        type="range"
        min={0}
        max={labels.length - 1}
        value={at}
        onChange={(e) => setAt(Number(e.target.value))}
        aria-label={t('coach.block.read', { title })}
        aria-valuetext={`${labels[at]}: ${series.map((s) => `${s.name} ${say(s.values[at])}`.trim()).join(', ')}`}
        className="sr-only focus:not-sr-only focus:w-full"
      />
      <div aria-hidden className="t-ui flex justify-between text-soft">
        <span>{labels[0]}</span>
        <span>{labels.at(-1)}</span>
      </div>
    </div>
  )
}

/** The values at the label being read. */
function Readout({ chart: { labels, series }, say, at }: Drawn & { at: number }) {
  return (
    <p className="t-ui flex flex-wrap gap-x-3 tabular-nums">
      <span className="font-semibold text-ink">{labels[at]}</span>
      {series.map((s, i) => (
        <span key={i} className="inline-flex items-center gap-1.5 text-ink">
          <span aria-hidden className="h-0.5 w-3" style={{ background: INK[i] }} />
          {series.length > 1 && `${s.name} `}
          {say(s.values[at])}
        </span>
      ))}
    </p>
  )
}

/** Products or places a tool found: the price beside the name, the shop's page one click away. */
export function OffersBlock({ offers }: { offers: Offer[] }) {
  const t = useT()
  return (
    <ul className="my-4 divide-y divide-rule border-y border-rule">
      {offers.map((o, i) => {
        const link = safeLink(o.url)
        return (
          <li key={i} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 py-2.5">
            <span className="min-w-0 flex-[1_1_12rem]">
              {link ? (
                <a
                  href={link}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold underline decoration-rule underline-offset-4 hover:decoration-vermilion focus-visible:outline-2 focus-visible:outline-vermilion"
                >
                  {o.title}
                  <ExternalLink
                    className="ml-1 inline size-3.5"
                    aria-label={t('coach.block.new_tab')}
                  />
                </a>
              ) : (
                <span className="font-semibold">{o.title}</span>
              )}
              <span className="t-ui block text-soft">
                {[o.shop, o.note].filter(Boolean).join(' · ')}
              </span>
            </span>
            <span className="font-semibold tabular-nums">{o.price}</span>
          </li>
        )
      })}
    </ul>
  )
}

/** Under a list of steps: all of them go to "My list" on Today. */
export function AddSteps({ steps }: { steps: string[] }) {
  const t = useT()
  const add = useAddTodo()
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle')
  const [left, setLeft] = useState(steps)
  const run = async () => {
    setState('busy')
    const todo = [...left]
    try {
      while (todo.length) {
        await add.mutateAsync({ title: todo[0] })
        todo.shift()
      }
      setState('done')
    } catch {
      setLeft(todo) // a second click goes on where it stopped
      setState('idle')
    }
  }
  return (
    <div className="mb-3">
      <Button
        size="xs"
        variant="outline"
        loading={state === 'busy'}
        disabled={state === 'done'}
        onClick={() => void run()}
      >
        <ListPlus />
        {t(state === 'done' ? 'coach.block.in_list' : 'coach.block.to_list')}
      </Button>
      <ErrorMessage error={add.error} />
    </div>
  )
}
