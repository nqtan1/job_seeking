import { useT } from '@/i18n'

/** One quiet line under what the AI wrote (last chat reply, letter, CV review). */
export function AiNote() {
  const t = useT()
  return <p className="text-xs text-muted-foreground">{t('ai.note')}</p>
}
