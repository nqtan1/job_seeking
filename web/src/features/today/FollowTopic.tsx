import { useState } from 'react'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Spinner } from '@/components/Spinner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect } from '@/components/ui/native-select'
import { type Graph, newId } from '@/features/helpers/graph'
import { detectZone } from '@/features/helpers/lib'
import { TimeFields } from '@/features/helpers/Schedules'
import { api } from '@/lib/api/client'
import { unwrap } from '@/lib/api/unwrap'
import { useInvalidating } from '@/lib/query'
import { useTodayText } from './messages'

const COUNTS = [3, 5, 10]
const WHATS = ['w.what_both', 'w.what_papers', 'w.what_news'] as const
const NAME_MAX = 60

type Text = ReturnType<typeof useTodayText>

/** An ordinary flow the person can open and change: Start → web search → Result (one AI use a
 *  run). The result is named `report`, so its sources are shown with it like a research report's. */
function topicGraph(t: Text, daily: boolean): Graph {
  const [start, search, end] = Array.from({ length: 3 }, newId)
  const field = (name: string, label: string) => ({ name, label, required: true })
  const query = t('w.query', { period: t(daily ? 'w.period_day' : 'w.period_week') })
  return {
    schema_version: 1,
    scope: [],
    nodes: [
      {
        type: 'input',
        id: start,
        position: { x: 0, y: 0 },
        fields: [
          field('topic', t('w.topic')),
          field('what', t('w.what')),
          field('count', t('w.count')),
        ],
      },
      {
        type: 'tool',
        id: search,
        position: { x: 340, y: 0 },
        tool: 'web_search',
        fixed: {},
        settings: {},
      },
      {
        type: 'output',
        id: end,
        position: { x: 680, y: 0 },
        fields: [field('report', t('w.found'))],
      },
    ],
    edges: [
      {
        id: newId(),
        from: { node: start, port: 'out' },
        to: search,
        map: [{ input: 'query', value: query }],
      },
      {
        id: newId(),
        from: { node: search, port: 'out' },
        to: end,
        map: [{ input: 'report', value: '{{text}}' }],
      },
    ],
  }
}

type Plan = {
  topic: string
  what: string
  count: number
  cadence: 'daily' | 'weekly'
  time: string
  weekday: number
}

/** The flow, its schedule and a first run. A refused schedule (the account's cap) takes the flow
 *  away again: nothing half-made stays behind. */
const useFollow = (t: Text) =>
  useInvalidating(
    async (p: Plan) => {
      const daily = p.cadence === 'daily'
      const flow = unwrap(
        await api.POST('/api/v1/flows', {
          body: {
            name: p.topic.slice(0, NAME_MAX),
            description: '',
            graph: topicGraph(t, daily),
            note: '',
          },
        }),
      )
      const path = { flow_id: flow.id }
      const inputs = { topic: p.topic, what: p.what, count: String(p.count) }
      try {
        unwrap(
          await api.POST('/api/v1/flows/{flow_id}/schedules', {
            params: { path },
            body: {
              cadence: p.cadence,
              at_time: p.time,
              weekday: daily ? null : p.weekday,
              timezone: detectZone(),
              inputs,
            },
          }),
        )
      } catch (e) {
        await api.DELETE('/api/v1/flows/{flow_id}', { params: { path } })
        throw e
      }
      // the first answer now, not next week. Refused (two flows already run)? The block is there
      // with its Run button, and the schedule stands.
      await api
        .POST('/api/v1/flows/{flow_id}/runs', {
          params: { path, header: { 'idempotency-key': newId() } },
          body: { inputs },
        })
        .catch(() => undefined)
      return flow.id
    },
    [['helper-flows'], ['helper-schedules'], ['today']],
  )

/** "5 new papers on a topic every week": says what to follow, and the block fills itself. */
export function FollowTopic({ onMade }: { onMade: (flowId: string) => void }) {
  const t = useTodayText()
  const [topic, setTopic] = useState('')
  const [what, setWhat] = useState<(typeof WHATS)[number]>(WHATS[0])
  const [count, setCount] = useState(5)
  const [cadence, setCadence] = useState<Plan['cadence']>('weekly')
  const [time, setTime] = useState('08:00')
  const [weekday, setWeekday] = useState(0)
  const follow = useFollow(t)
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault()
        const plan = { topic: topic.trim(), what: t(what), count, cadence, time, weekday }
        if (plan.topic) follow.mutate(plan, { onSuccess: onMade })
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor="topic">{t('w.topic')}</Label>
        <Input
          id="topic"
          required
          maxLength={200}
          value={topic}
          placeholder={t('w.topic_eg')}
          onChange={(e) => setTopic(e.target.value)}
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-[2fr_1fr_1fr]">
        <Choice id="topic-what" label={t('w.what')} value={what} set={setWhat}>
          {WHATS.map((w) => [w, t(w)])}
        </Choice>
        <Choice
          id="topic-count"
          label={t('w.count')}
          value={String(count)}
          set={(v) => setCount(Number(v))}
        >
          {COUNTS.map((n) => [String(n), String(n)])}
        </Choice>
        <Choice id="topic-cadence" label={t('w.often')} value={cadence} set={setCadence}>
          {[
            ['weekly', t('w.weekly')],
            ['daily', t('w.daily')],
          ]}
        </Choice>
      </div>
      <TimeFields
        weekly={cadence === 'weekly'}
        time={time}
        setTime={setTime}
        weekday={weekday}
        setWeekday={setWeekday}
      />
      <p className="t-note">{t('w.cost')}</p>
      <ErrorMessage error={follow.error} />
      <Button type="submit" disabled={follow.isPending || !topic.trim()}>
        {follow.isPending && <Spinner />}
        {t('w.follow_go')}
      </Button>
    </form>
  )
}

function Choice<T extends string>(p: {
  id: string
  label: string
  value: T
  set: (v: T) => void
  children: [T, string][]
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={p.id}>{p.label}</Label>
      <NativeSelect
        id={p.id}
        className="w-full"
        value={p.value}
        onChange={(e) => p.set(e.target.value as T)}
      >
        {p.children.map(([v, label]) => (
          <option key={v} value={v}>
            {label}
          </option>
        ))}
      </NativeSelect>
    </div>
  )
}
