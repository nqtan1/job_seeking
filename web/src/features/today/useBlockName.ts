import { useFlows } from '@/features/helpers/api'
import type { TodayBlock } from './layout'
import { useTodayText } from './messages'

/** The name of a block: the person's own, else its flow's, else the app's. */
export function useBlockName() {
  const t = useTodayText()
  const flows = useFlows()
  return (b: TodayBlock) =>
    b.title ||
    (b.kind === 'flow'
      ? (flows.data?.find((f) => f.id === b.flow_id)?.name ?? t('w.flow'))
      : t(
          b.kind === 'calendar' || b.kind === 'diary'
            ? `w.${b.kind}`
            : b.kind === 'checklist'
              ? 'd.list'
              : `d.${b.kind}`,
        ))
}
