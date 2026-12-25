import { ErrorMessage } from '@/components/ErrorMessage'
import { skillErrorCode } from './lib'
import { useAgentsText, type AgentsKey } from './messages'

/** A skills error in plain words (stale copy, name taken, the two caps); any other error as usual. */
export function SkillError({ error }: { error: unknown }) {
  const t = useAgentsText()
  const code = skillErrorCode(error)
  return <ErrorMessage error={error} text={code ? t(`err.${code}` as AgentsKey) : undefined} />
}
