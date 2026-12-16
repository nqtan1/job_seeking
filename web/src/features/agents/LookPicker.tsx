import { AgentAvatar } from '@/components/agent/AgentAvatar'
import { avatarFromSeed } from '@/components/agent/lib'
import { ErrorMessage } from '@/components/ErrorMessage'
import { toast } from '@/lib/toast'
import { cn } from 'cn'
import { type AgentDetail, usePatchLook } from './api'
import { useAgentsText } from './messages'

const CHOICES = 8

/** A few faces made from the agent's id (stable per agent); picking one saves it at once. */
export function LookPicker({ agent }: { agent: AgentDetail }) {
  const t = useAgentsText()
  const save = usePatchLook(agent.id)
  const looks = Array.from({ length: CHOICES }, (_, i) => avatarFromSeed(`${agent.id}:${i}`))
  return (
    <div className="space-y-3">
      <p className="t-note">{t('agents.look_lead')}</p>
      <ul className="flex flex-wrap gap-3">
        {[agent.avatar, ...looks].map((spec, i) => {
          const current = i === 0
          return (
            <li key={`${spec.seed}-${i}`}>
              <button
                type="button"
                aria-pressed={current}
                aria-label={current ? t('agents.look_current') : t('agents.look_option', { n: i })}
                disabled={save.isPending}
                onClick={() =>
                  !current && save.mutate(spec, { onSuccess: () => toast(t('agents.look_saved')) })
                }
                className={cn(
                  'grid size-16 place-items-center rounded-full border-2 bg-sheet outline-offset-2 focus-visible:outline-2 focus-visible:outline-vermilion',
                  current ? 'border-vermilion' : 'border-rule',
                )}
              >
                <AgentAvatar spec={spec} size={48} />
              </button>
            </li>
          )
        })}
      </ul>
      <ErrorMessage error={save.error} />
    </div>
  )
}
