import { AgentAvatar } from './AgentAvatar'
import type { AvatarSpec, Mood } from './lib'

/** An agent's presence: its character on a paper disc with the name beside it. */
export function Pip({
  spec,
  name,
  mood,
  size = 40,
}: {
  spec: AvatarSpec
  name: string
  mood?: Mood
  size?: number
}) {
  return (
    <span className="inline-flex items-start gap-2">
      <span className="rounded-full border border-rule bg-sheet p-1">
        <AgentAvatar spec={spec} mood={mood} size={size} />
      </span>
      <span className="max-w-40 pt-2.5 text-sm font-medium break-words text-ink">{name}</span>
    </span>
  )
}
