import { Plus } from 'lucide-react'
import { Link } from 'react-router'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Modal } from '@/components/Modal'
import { Button } from '@/components/ui/button'
import { useFlows } from '@/features/helpers/api'
import { FollowTopic } from './FollowTopic'
import { type Column, keyOf, STANDARD, type TodayBlock } from './layout'
import { useTodayText } from './messages'
import { useBlockName } from './useBlockName'

/** The panel that adds a block to a column: follow a topic, one of your flows, or a built-in one
 *  that was taken away. */
export function AddBlock({
  blocks,
  column,
  flowsOn,
  diaryOn,
  onAdd,
  onClose,
}: {
  blocks: TodayBlock[]
  column: Column
  flowsOn: boolean
  diaryOn: boolean
  /** `made`: the flow was just created for it, so the page is saved at once. */
  onAdd: (block: TodayBlock, made?: boolean) => void
  onClose: () => void
}) {
  const t = useTodayText()
  const nameOf = useBlockName()
  const there = new Set(blocks.map(keyOf))
  const optional: TodayBlock[] = diaryOn ? [{ kind: 'diary', column }] : []
  const missing = [...STANDARD, ...optional].filter((b) => !there.has(b.kind))
  const flow = (flow_id: string): TodayBlock => ({ kind: 'flow', column, flow_id })
  return (
    <Modal open side label={t('w.add')} onClose={onClose}>
      <div className="h-full space-y-6 overflow-y-auto p-5">
        <header className="flex items-center gap-3">
          <h2 className="t-display-m mr-auto">{t('w.add')}</h2>
          <Button variant="ghost" onClick={onClose}>
            {t('w.close')}
          </Button>
        </header>
        {flowsOn && (
          <>
            <section aria-labelledby="follow-h" className="space-y-3">
              <h3 id="follow-h" className="t-caps">
                {t('w.follow')}
              </h3>
              <p className="t-note">{t('w.follow_hint')}</p>
              <FollowTopic onMade={(id) => onAdd(flow(id), true)} />
            </section>
            <Flows there={there} pick={(id) => onAdd(flow(id))} />
          </>
        )}
        {missing.length > 0 && (
          <section aria-labelledby="builtin-h" className="space-y-1">
            <h3 id="builtin-h" className="t-caps">
              {t('w.builtin')}
            </h3>
            <ul>
              {missing.map((b) => (
                <Row key={b.kind} name={nameOf(b)} add={() => onAdd({ ...b, column })} />
              ))}
            </ul>
          </section>
        )}
      </div>
    </Modal>
  )
}

function Flows({ there, pick }: { there: Set<string>; pick: (id: string) => void }) {
  const t = useTodayText()
  const flows = useFlows()
  const left = flows.data?.filter((f) => !there.has(f.id)) ?? []
  return (
    <section aria-labelledby="flows-h" className="space-y-1">
      <h3 id="flows-h" className="t-caps">
        {t('w.your_flows')}
      </h3>
      <ErrorMessage error={flows.error} />
      {flows.data && left.length === 0 && (
        <p className="t-note">
          {t('w.no_flows')}{' '}
          <Link to="/automate" className="text-vermilion underline">
            {t('d.results_go')}
          </Link>
        </p>
      )}
      <ul>
        {left.map((f) => (
          <Row key={f.id} name={f.name} add={() => pick(f.id)} />
        ))}
      </ul>
    </section>
  )
}

function Row({ name, add }: { name: string; add: () => void }) {
  const t = useTodayText()
  return (
    <li className="flex items-center gap-3 border-b border-rule py-2">
      <span className="min-w-0 flex-1 break-words">{name}</span>
      <Button size="sm" variant="outline" aria-label={t('w.add_named', { name })} onClick={add}>
        <Plus data-icon="inline-start" />
        {t('w.add_go')}
      </Button>
    </li>
  )
}
