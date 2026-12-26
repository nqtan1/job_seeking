import { Mic } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Spinner } from '@/components/Spinner'
import { Button } from '@/components/ui/button'
import { describeError } from '@/lib/problem'
import type { Dictation } from './lib'
import { useVoiceText } from './messages'
import type { Recording } from './recorder'

export function MicButton({ mic }: { mic: Dictation }) {
  const t = useVoiceText()
  if (!mic.supported) return null
  const busy = mic.state.step !== 'idle' && mic.state.step !== 'problem'
  return (
    <Button
      data-mic
      type="button"
      size="icon"
      variant="ghost"
      className="size-9 shrink-0 rounded-full aria-disabled:opacity-50 pointer-coarse:size-11"
      aria-label={t('voice.mic')}
      title={t('voice.mic')}
      aria-disabled={busy} // still focusable: Cancel gives the focus back to it
      onClick={mic.press}
    >
      <Mic />
    </Button>
  )
}

/** The level and the time, looked at only: a screen reader is told the state once. */
function Meter({ recording }: { recording: Recording }) {
  const [now, setNow] = useState({ level: 0, seconds: 0 })
  useEffect(() => {
    const from = Date.now()
    const tick = setInterval(
      () => setNow({ level: recording.level(), seconds: Math.floor((Date.now() - from) / 1000) }),
      150,
    )
    return () => clearInterval(tick)
  }, [recording])
  return (
    <>
      <span aria-hidden className="h-1.5 min-w-8 flex-1 overflow-hidden rounded-full bg-ink/10">
        <span
          className="block h-full rounded-full bg-vermilion transition-[width]"
          style={{ width: `${now.level * 100}%` }}
        />
      </span>
      <span className="tabular-nums">
        {Math.floor(now.seconds / 60)}:{String(now.seconds % 60).padStart(2, '0')}
      </span>
    </>
  )
}

/** The keyboard follows each step, unless the person is typing. */
const follows = () => !(document.activeElement instanceof HTMLTextAreaElement)

/** Made anew for each step (its `key`): `autoFocus` works on a new button only. */
function Row({ mic }: { mic: Dictation }) {
  const t = useVoiceText()
  const { state } = mic
  const cancel = (label: 'voice.cancel' | 'voice.close' | 'voice.later', focus = false) => (
    <Button type="button" size="sm" variant="ghost" autoFocus={focus} onClick={mic.cancel}>
      {t(label)}
    </Button>
  )
  if (state.step === 'note')
    return (
      <>
        <p className="min-w-0 flex-[1_1_14rem]">{t('voice.note')}</p>
        <span className="flex gap-2">
          {cancel('voice.later')}
          <Button type="button" size="sm" autoFocus={follows()} onClick={mic.ok}>
            {t('voice.ok')}
          </Button>
        </span>
      </>
    )
  if (state.step === 'recording')
    return (
      <>
        <Meter recording={state.recording} />
        {cancel('voice.cancel')}
        <Button type="button" size="sm" autoFocus={follows()} onClick={state.done}>
          {t('voice.done')}
        </Button>
      </>
    )
  if (state.step === 'problem')
    return (
      <>
        <p role="alert" className="min-w-0 flex-[1_1_14rem] text-vermilion">
          {state.key ? t(state.key) : describeError(state.error)}
        </p>
        <span className="flex gap-2">
          {cancel('voice.close', follows())}
          {state.sound && (
            <Button type="button" size="sm" onClick={() => mic.retry(state.sound!)}>
              {t('voice.retry')}
            </Button>
          )}
        </span>
      </>
    )
  return (
    <>
      <Spinner />
      <span className="min-w-0 flex-1">
        {t(state.step === 'starting' ? 'voice.starting' : 'voice.writing')}
      </span>
      {cancel('voice.cancel', follows())}
    </>
  )
}

/** What dictation is doing, inside the message box. */
export function DictationRow({ mic }: { mic: Dictation }) {
  const t = useVoiceText()
  if (!mic.supported) return null
  const { step } = mic.state
  return (
    <>
      <p role="status" className="sr-only">
        {step === 'recording' ? t('voice.recording') : step === 'writing' ? t('voice.writing') : ''}
      </p>
      {step !== 'idle' && (
        <div className="t-ui flex shrink-0 flex-wrap items-center justify-end gap-2 px-2 pt-1">
          <Row key={step} mic={mic} />
        </div>
      )}
    </>
  )
}
