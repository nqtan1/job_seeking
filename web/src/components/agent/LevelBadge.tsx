import { useI18n } from '@/i18n'
import { LEVEL_NAMES, type Level } from './lib'

/** A0-A4 with its name: the code for scanning, the words for meaning. */
export function LevelBadge({ level }: { level: Level }) {
  const { lang } = useI18n()
  return (
    <span className="inline-flex items-baseline gap-1.5 rounded-sm border border-rule px-1.5 py-0.5 text-xs text-ink">
      <b className="font-mono">A{level}</b>
      <span className="text-soft">{LEVEL_NAMES[level][lang]}</span>
    </span>
  )
}
