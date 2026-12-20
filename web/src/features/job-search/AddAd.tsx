import { useState } from 'react'
import { ErrorMessage } from '@/components/ErrorMessage'
import { StepProgress } from '@/components/StepProgress'
import { Button } from '@/components/ui/button'
import { useT } from '@/i18n'
import { cn } from 'cn'
import { FileEntry, ManualEntry } from './AddOffer'
import type { useAddJob } from './api'

const WAY =
  't-caps min-h-11 border-b-2 rounded-(--control-radius) outline-offset-2 focus-visible:outline-2 focus-visible:outline-vermilion'

/** Daybook: "add a job ad" in the offers' side column, one way at a time (paste the text, or upload files).
 *  The forms are the old ones; a new job is selected once read. */
export function AddAd(p: {
  add: ReturnType<typeof useAddJob>
  onAdded: (id: string) => void
  onClose: () => void
}) {
  const t = useT()
  const [way, setWay] = useState<'paste' | 'file'>('paste')
  const option = (w: typeof way, label: string) => (
    <Button
      variant="ghost"
      aria-pressed={way === w}
      onClick={() => setWay(w)}
      className={cn(
        WAY,
        'h-auto rounded-none px-0 hover:bg-transparent',
        way === w ? 'border-vermilion text-ink' : 'border-transparent text-soft hover:text-ink',
      )}
    >
      {label}
    </Button>
  )
  return (
    <section aria-labelledby="add-ad-h" className="space-y-3">
      <div className="flex items-baseline gap-3">
        <h2 id="add-ad-h" className="t-display-m flex-1">
          {t('jobs.add_own')}
        </h2>
        <Button variant="ghost" size="sm" onClick={p.onClose}>
          {t('jobs.cancel')}
        </Button>
      </div>
      <div role="group" aria-label={t('jobs.add_own')} className="flex gap-5 border-b border-rule">
        {option('paste', t('jobs.paste_title'))}
        {option('file', t('jobs.upload_title'))}
      </div>
      {way === 'paste' ? (
        <>
          {p.add.isPending && (
            <StepProgress steps={[t('jobs.step_read'), t('jobs.step_extract')]} />
          )}
          {p.add.isError && <ErrorMessage error={p.add.error} />}
          <ManualEntry add={p.add} onAdded={p.onAdded} />
        </>
      ) : (
        <FileEntry onAdded={p.onAdded} />
      )}
    </section>
  )
}
