import { useState } from 'react'
import { Modal } from '@/components/Modal'
import { Kicker } from '@/components/type/Kicker'
import { Button } from '@/components/ui/button'
import { GOOGLE_SCOPE, GUIDES, type GuideId, googleRedirect } from './guides'
import { useToolsText } from './messages'

/** A read-only value with a Copy button; "Copied" shows for a moment. */
function CopyBox({ label, value }: { label: string; value: string }) {
  const t = useToolsText()
  const [copied, setCopied] = useState(false)
  const copy = () =>
    void navigator.clipboard?.writeText(value).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    })
  return (
    <div className="space-y-1">
      <p className="t-ui font-semibold">{label}</p>
      <div className="flex flex-wrap items-center gap-2">
        <code className="t-note min-w-0 flex-1 break-all rounded-(--control-radius) border px-2 py-1">
          {value}
        </code>
        <Button
          type="button"
          variant="outline"
          onClick={copy}
          aria-label={`${t('tools.guide.copy')}: ${label}`}
        >
          {copied ? t('tools.guide.copied') : t('tools.guide.copy')}
        </Button>
      </div>
    </div>
  )
}

/** "How to set this up": a popup with the steps, the values to copy and the server settings to
 *  set. Keys are never typed here: they stay server secrets. `ready` (when known) = the server
 *  already has its settings. */
export function SetupGuideButton({ id, ready }: { id: GuideId; ready?: boolean }) {
  const t = useToolsText()
  const [open, setOpen] = useState(false)
  const guide = GUIDES[id]
  const close = () => setOpen(false)
  return (
    <>
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>
        {t('tools.guide.open')}
      </Button>
      <Modal open={open} label={t('tools.guide.open')} onClose={close} side>
        <div className="space-y-4 p-4 sm:p-6">
          <Kicker>{t(`tools.guide.${id}.title`)}</Kicker>
          {ready !== undefined && (
            <p role="status" className="t-ui font-semibold">
              {t(ready ? 'tools.guide.ready' : 'tools.guide.missing')}
            </p>
          )}
          <ol className="list-decimal space-y-2 ps-5 t-body">
            {guide.steps.map((k) => (
              <li key={k}>{t(k)}</li>
            ))}
          </ol>
          {id === 'google' && (
            <>
              <CopyBox label={t('tools.guide.redirect')} value={googleRedirect()} />
              <CopyBox label={t('tools.guide.scope')} value={GOOGLE_SCOPE} />
            </>
          )}
          <div className="space-y-2">
            <p className="t-ui font-semibold">{t('tools.guide.settings')}</p>
            <ul className="space-y-1">
              {guide.settings.map((s) => (
                <li key={s}>
                  <code className="t-note break-all">{s}</code>
                </li>
              ))}
            </ul>
            <p className="t-note">{t('tools.guide.restart')}</p>
          </div>
          <Button type="button" onClick={close}>
            {t('tools.guide.close')}
          </Button>
        </div>
      </Modal>
    </>
  )
}
