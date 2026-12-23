import { useT } from '@/i18n'

/** The whole text of an offer; a long one scrolls in its own box, never taller than half the window. */
export function AdText({ text }: { text: string }) {
  const t = useT()
  return (
    <div
      role="region"
      aria-label={t('jobs.ad_text')}
      tabIndex={0}
      className="relative max-h-[50dvh] overflow-y-auto rounded-md border p-3 text-sm leading-relaxed break-words whitespace-pre-line focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
    >
      {text}
    </div>
  )
}
