import { ErrorMessage } from '@/components/ErrorMessage'
import { Modal } from '@/components/Modal'
import { ListSkeleton } from '@/components/Skeleton'
import { Button } from '@/components/ui/button'
import { useSaveSettings, useSettings } from './api'
import { timezone } from './lib'
import { useDiaryText } from './messages'

const CHOICES = [
  ['automatic', 'automatic'],
  ['full_days', 'full_days'],
  ['include_calendar', 'calendar'],
  ['include_chats', 'chats'],
] as const

/** The diary's choices, set in its own window: each one is saved as it is ticked. */
export function SettingsPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useDiaryText()
  return (
    <Modal open={open} side label={t('diary.settings')} onClose={onClose}>
      <div className="h-full space-y-4 overflow-y-auto p-5">
        <header className="flex items-center gap-3">
          <h2 className="t-display-m flex-[1_1_12rem]">{t('diary.settings')}</h2>
          <Button variant="ghost" onClick={onClose}>
            {t('diary.close')}
          </Button>
        </header>
        <Choices />
      </div>
    </Modal>
  )
}

function Choices() {
  const t = useDiaryText()
  const settings = useSettings()
  const save = useSaveSettings()
  // while saving, the boxes show what was asked, and the next tick builds on it
  const value = save.isPending ? save.variables : settings.data
  if (!value) return settings.error ? <ErrorMessage error={settings.error} /> : <ListSkeleton />
  return (
    <>
      {CHOICES.map(([field, words]) => (
        <div key={field}>
          <label className="flex items-center gap-2 pointer-coarse:min-h-11">
            <input
              type="checkbox"
              className="pointer-coarse:size-5"
              aria-describedby={`diary-${field}`}
              checked={value[field]}
              onChange={(e) =>
                save.mutate({ ...value, [field]: e.target.checked, timezone: timezone() })
              }
            />
            {t(`diary.set.${words}`)}
          </label>
          <p id={`diary-${field}`} className="t-note">
            {t(`diary.set.${words}_hint`)}
          </p>
        </div>
      ))}
      <p className="t-note">{t('diary.set.zone', { zone: timezone() })}</p>
      <ErrorMessage error={save.error} />
    </>
  )
}
