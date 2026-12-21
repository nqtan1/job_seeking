import { Plus } from 'lucide-react'
import { useRef } from 'react'
import { Link } from 'react-router'
import { useT } from '@/i18n'
import { Button } from '@/components/ui/button'
import { toolText, useTools, useToolsStatus } from '@/lib/tools'
import { ToolHealthDot } from './ToolHealth'
import { TOOL_DRAG, typeKey } from './graph'

/** The one "+ Add" menu: a helper, an action, a condition or a clean-text step. */
export function AddMenu({
  disabled,
  helpers,
  onHelper,
  onTool,
  onCondition,
  onTransform,
}: {
  disabled: boolean
  helpers: { id: string; name: string }[]
  onHelper: (id: string) => void
  onTool: (tool: string) => void
  onCondition: () => void
  onTransform: () => void
}) {
  const t = useT()
  const tools = useTools()
  const health = useToolsStatus().data?.tools
  const ref = useRef<HTMLDetailsElement>(null)
  const item =
    't-ui block min-h-9 w-full px-2 py-1.5 text-left outline-offset-[-2px] hover:bg-paper focus-visible:outline-2 focus-visible:outline-vermilion'
  const head = 't-caps px-2 pt-2 pb-1 text-soft'
  const pick = (f: () => void) => () => {
    if (ref.current) ref.current.open = false
    f()
  }
  if (disabled)
    return (
      <Button size="sm" disabled>
        <Plus data-icon="inline-start" />
        {t('helpers.flow.add')}
      </Button>
    )
  return (
    <details
      ref={ref}
      className="relative"
      onKeyDown={(e) => e.key === 'Escape' && ref.current && (ref.current.open = false)}
    >
      <summary className="inline-flex h-7 cursor-pointer list-none items-center gap-1 border border-ink bg-sheet px-2.5 t-ui font-semibold outline-offset-2 select-none hover:bg-paper focus-visible:outline-2 focus-visible:outline-vermilion pointer-coarse:h-11 [&::-webkit-details-marker]:hidden">
        <Plus aria-hidden className="size-4" />
        {t('helpers.flow.add')}
      </summary>
      <div className="absolute top-full left-0 z-20 mt-1 max-h-96 w-60 overflow-y-auto border border-ink bg-sheet p-1 shadow-lg">
        <p className={head}>{t('helpers.node.agent')}</p>
        {helpers.map((a) => (
          <button key={a.id} type="button" className={item} onClick={pick(() => onHelper(a.id))}>
            {a.name}
          </button>
        ))}
        {helpers.length === 0 && (
          <p className="t-note px-2 pb-1">
            {t('helpers.flow.no_agent')}{' '}
            <Link to="/agents" className="text-vermilion underline underline-offset-2">
              {t('helpers.flow.new_agent')}
            </Link>
          </p>
        )}
        <p className={head}>{t('helpers.node.tool')}</p>
        {(tools.data ?? []).map(({ id }) => (
          <button
            key={id}
            type="button"
            className={`${item} flex items-center justify-between gap-2`}
            draggable
            onDragStart={(e) => e.dataTransfer.setData(TOOL_DRAG, id)}
            onClick={pick(() => onTool(id))}
          >
            {toolText(t, id, 'name')}
            <ToolHealthDot health={health?.[id]} />
          </button>
        ))}
        <button type="button" className={item} onClick={pick(onCondition)}>
          {t('helpers.node.condition')}
        </button>
        <button type="button" className={item} onClick={pick(onTransform)}>
          {t(typeKey('transform'))}
        </button>
      </div>
    </details>
  )
}
