import { useState } from 'react'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Modal } from '@/components/Modal'
import { Kicker } from '@/components/type/Kicker'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useOwnKeys, useSaveOwnKeys } from './api'
import { GOOGLE_SCOPE, GUIDES, type Guide, type GuideId, googleRedirect } from './guides'
import { type ToolsKey, useToolsText } from './messages'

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

/** The keys the person types here: sealed on the server, never shown again (only "Saved"), and
 *  used by the tool instead of the server's. Leave a box empty to keep what is saved. */
function KeysForm({ own }: { own: Guide['own'] }) {
  const t = useToolsText()
  const saved = useOwnKeys().data ?? []
  const save = useSaveOwnKeys()
  const [values, setValues] = useState<Record<string, string>>({})
  const typed = Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim()))
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault()
        save.mutate(typed, { onSuccess: () => setValues({}) })
      }}
    >
      {own.map((k) => (
        <div key={k.key} className="space-y-1">
          <Label htmlFor={`key-${k.key}`}>{t(`tools.key.${k.key}` as ToolsKey)}</Label>
          <Input
            id={`key-${k.key}`}
            type={k.secret ? 'password' : 'text'}
            autoComplete="off"
            value={values[k.key] ?? ''}
            placeholder={saved.includes(k.key) ? t('tools.guide.saved') : ''}
            onChange={(e) => setValues({ ...values, [k.key]: e.target.value })}
          />
        </div>
      ))}
      <p className="t-note">{t('tools.guide.own_note')}</p>
      <Button type="submit" disabled={!Object.keys(typed).length || save.isPending}>
        {t('tools.guide.save')}
      </Button>
      {save.isSuccess && (
        <p role="status" className="t-note">
          {t('tools.guide.saved_ok')}
        </p>
      )}
      {save.error && <ErrorMessage error={save.error} />}
    </form>
  )
}

/** "How to set this up": a popup with the steps, the values to copy and the form for the person's
 *  own keys. `ready` (when known) = the tool already has what it needs. */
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
          <KeysForm own={guide.own} />
          <Button type="button" onClick={close}>
            {t('tools.guide.close')}
          </Button>
        </div>
      </Modal>
    </>
  )
}
