import { Markdown } from '@/features/coach/Markdown'
import { fieldLabel, inWords, isRecord, isShort, type YesNo } from './answer'

/** Records as a table: one column per field any of them has. */
function Records({ rows, say }: { rows: Record<string, unknown>[]; say: YesNo }) {
  const columns = [...new Set(rows.flatMap(Object.keys))].filter((k) => !k.startsWith('_'))
  return (
    <div className="overflow-x-auto">
      <table>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c} scope="col">
                {fieldLabel(c)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {columns.map((c) => (
                <td key={c}>{inWords(r[c], say)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Short values side by side, like the key facts at the top of a report. */
function Facts({ items, say }: { items: [string, unknown][]; say: YesNo }) {
  return (
    <dl className="m-0 grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-x-6 gap-y-4 border-b border-rule pb-5">
      {items.map(([name, v]) => (
        <div key={name} className="min-w-0">
          <dt className="t-caps text-soft">{name}</dt>
          <dd className="t-lead m-0 mt-1 break-words text-ink">
            {typeof v === 'string' ? <Markdown>{v}</Markdown> : inWords(v, say)}
          </dd>
        </div>
      ))}
    </dl>
  )
}

function Value({ v, say }: { v: unknown; say: YesNo }) {
  if (Array.isArray(v) && v.every(isRecord)) return <Records rows={v} say={say} />
  if (Array.isArray(v))
    return (
      <ul className="list-disc space-y-1.5 pl-5">
        {v.map((x, i) => (
          <li key={i}>
            <Markdown>{inWords(x, say)}</Markdown>
          </li>
        ))}
      </ul>
    )
  if (isRecord(v))
    return <Facts items={Object.entries(v).map(([k, x]) => [fieldLabel(k), x])} say={say} />
  return <Markdown>{inWords(v, say)}</Markdown>
}

/** A result with several fields: the short ones as key facts, then a titled section for each of
 *  the others. A single field is the answer itself, without a title. */
export function AnswerFields({
  fields,
  labelOf,
  say,
}: {
  fields: [string, unknown][]
  labelOf: (k: string) => string
  say: YesNo
}) {
  if (fields.length === 1) return <Value v={fields[0][1]} say={say} />
  const short = fields.filter(([, v]) => isShort(v))
  return (
    <>
      {short.length > 0 && <Facts items={short.map(([k, v]) => [labelOf(k), v])} say={say} />}
      {fields
        .filter(([, v]) => !isShort(v))
        .map(([k, v]) => (
          <section key={k}>
            <h3>{labelOf(k)}</h3>
            <Value v={v} say={say} />
          </section>
        ))}
    </>
  )
}
