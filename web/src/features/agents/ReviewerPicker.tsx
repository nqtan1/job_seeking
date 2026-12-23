import { ErrorMessage } from '@/components/ErrorMessage'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Label } from '@/components/ui/label'
import { toast } from '@/lib/toast'
import { type AgentDetail, useAgents, usePatchReviewer } from './api'
import { useAgentsText } from './messages'

/** Who looks at this agent's steps that wait for approval: the person (default) or a higher agent,
 *  which approves, rejects or hands the step back. It never approves what only the person may. */
export function ReviewerPicker({ agent }: { agent: AgentDetail }) {
  const t = useAgentsText()
  const save = usePatchReviewer(agent.id)
  const others = (useAgents().data ?? []).filter(
    (x) => x.id !== agent.id && !x.archived && x.level >= agent.level,
  )
  return (
    <div className="space-y-1">
      <Label htmlFor="agent-reviewer">{t('agents.reviewer')}</Label>
      <NativeSelect
        id="agent-reviewer"
        value={agent.reviewer_id ?? ''}
        disabled={save.isPending}
        onChange={(e) =>
          save.mutate(e.target.value || null, {
            onSuccess: () => toast(t('agents.reviewer_saved')),
          })
        }
      >
        <NativeSelectOption value="">{t('agents.reviewer_me')}</NativeSelectOption>
        {others.map((x) => (
          <NativeSelectOption key={x.id} value={x.id}>
            {x.name}
          </NativeSelectOption>
        ))}
      </NativeSelect>
      <p className="t-note">{t('agents.reviewer_hint')}</p>
      <ErrorMessage error={save.error} />
    </div>
  )
}
