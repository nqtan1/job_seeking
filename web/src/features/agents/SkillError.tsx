import { ErrorMessage } from '@/components/ErrorMessage'
import { skillErrorCode } from './lib'
import { useAgentsText, type AgentsKey } from './messages'

/** A skills error in plain words (stale copy, name taken, the two caps); any other error as usual. */
export function SkillError({ error }: { error: unknown }) {
  const t = useAgentsText()
  const code = skillErrorCode(error)
  if (!code) return <ErrorMessage error={error} />
  return (
    <p role="alert" className="t-ui text-vermilion">
      {t(`err.${code}` as AgentsKey)}
    </p>
  )
}
