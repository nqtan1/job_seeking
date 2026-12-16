import type { Level } from './lib'
import { useAgentText } from './messages'

/** A0-A4 with its name: the code for scanning, the words for meaning. */
export function LevelBadge({ level }: { level: Level }) {
  const t = useAgentText()
  return (
    <span className="inline-flex items-baseline gap-1.5 rounded-sm border border-rule px-1.5 py-0.5 text-xs text-ink">
      <b className="font-mono">A{level}</b>
      <span className="text-soft">{t(`agent.level.${level}`)}</span>
    </span>
  )
}
