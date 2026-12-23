import './lib' // registers the Studio messages
import { Play, XCircle } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { Panel } from '@/components/Panel'
import { Button } from '@/components/ui/button'
import { Rating } from '@/features/results/Rating'
import { useMe } from '@/lib/me'
import { useT } from '@/i18n'
import { type Run, useFlow, useSpecs } from './api'
import type { Graph } from './graph'
import { RunDialog } from './RunDialog'

/** A rejected run, in words, with a new run of the same inputs and the note as its focus. */
export function Rejected({ run, graph, note }: { run: Run; graph: Graph; note: string }) {
  const t = useT()
  const navigate = useNavigate()
  const flow = useFlow(run.flow_id)
  const { specs } = useSpecs(graph)
  const [open, setOpen] = useState(false)
  const inputs = Object.fromEntries(Object.entries(run.inputs).map(([k, v]) => [k, String(v)]))
  const input = graph.nodes.find((n) => n.type === 'input')
  const hasFocus = input?.type === 'input' && input.fields.some((f) => f.name === 'focus')
  return (
    <Panel title={t('helpers.review.rejected')} icon={XCircle}>
      {note && <p className="text-sm break-words whitespace-pre-wrap">{note}</p>}
      <p className="text-sm text-muted-foreground">{t('helpers.review.rejected_hint')}</p>
      <Button disabled={!flow.data} onClick={() => setOpen(true)}>
        <Play data-icon="inline-start" />
        {t(note && hasFocus ? 'helpers.review.again_note' : 'helpers.live.again')}
      </Button>
      {open && flow.data && (
        <RunDialog
          open
          flow={flow.data}
          graph={graph}
          specs={specs}
          initial={note && hasFocus ? { ...inputs, focus: note } : inputs}
          onStarted={(id) => navigate(`/automations/runs/${id}`)}
          onClose={() => setOpen(false)}
        />
      )}
    </Panel>
  )
}

/** "Was this useful?", for accounts that keep results. */
export function RunRating({ run }: { run: Run }) {
  if (!useMe().data?.results_enabled) return null
  return <Rating key={run.id} runId={run.id} rating={run.rating} note={run.feedback} />
}
