import { AudioLines } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Button } from '@/components/ui/button'
import { agree, hasAgreed } from './lib'
import { useVoiceText } from './messages'
import { askTalk, endTalk, startTalk, tapTalk, useLevel, type useTalk } from './conversation'

type View = ReturnType<typeof useTalk>

/** In the place of Send while the box is empty: one tap, then only the voice. */
export function TalkButton() {
  const t = useVoiceText()
  return (
    <Button
      type="button"
      size="icon"
      className="size-9 shrink-0 rounded-full pointer-coarse:size-11"
      aria-label={t('talk.start')}
      title={t('talk.start')}
      onClick={() => (hasAgreed('talk') ? startTalk() : askTalk('talk.note'))}
    >
      <AudioLines />
    </Button>
  )
}

/** Over the message box: what to know before the first talk, or why the last one ended. */
export function TalkNote({ view }: { view: View }) {
  const t = useVoiceText()
  if (view.step !== 'off' || (!view.key && !view.error)) return null
  if (view.error) return <ErrorMessage error={view.error} text={view.key && t(view.key)} />
  const first = view.key === 'talk.note'
  return (
    <div className="t-ui flex flex-wrap items-center justify-end gap-2 pt-2">
      <p role="status" className="min-w-0 flex-[1_1_14rem]">
        {t(view.key!)}
      </p>
      <span className="flex gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={() => askTalk()}>
          {t(first ? 'voice.later' : 'voice.close')}
        </Button>
        {first && (
          <Button
            type="button"
            size="sm"
            autoFocus
            onClick={() => {
              agree('talk')
              startTalk()
            }}
          >
            {t('talk.ok')}
          </Button>
        )}
      </span>
    </div>
  )
}

/** The voice as a circle that grows with it. */
function Orb({ live }: { live: boolean }) {
  const circle = useRef<HTMLSpanElement>(null)
  useLevel((level) => {
    if (circle.current)
      circle.current.style.transform = `scale(${live ? 0.55 + level * 0.45 : 0.55})`
  })
  return (
    <span
      aria-hidden
      className="grid size-12 shrink-0 place-items-center rounded-full bg-vermilion/15"
    >
      <span
        ref={circle}
        className="size-full scale-[0.55] rounded-full bg-vermilion transition-transform duration-100"
      />
    </span>
  )
}

/** In the place of the message box while the person talks: the chat stays in sight above it. */
export function TalkBar({ view }: { view: View }) {
  const t = useVoiceText()
  const { step } = view
  const bar = useRef<HTMLElement>(null)
  // a folded phone hides Today's chat: nothing may listen without showing it
  useEffect(() => {
    const look = () => bar.current?.getClientRects().length === 0 && endTalk()
    window.addEventListener('resize', look)
    return () => window.removeEventListener('resize', look)
  }, [])
  if (step === 'off') return null
  const act = step === 'hearing' ? 'talk.send' : step === 'speaking' ? 'talk.interrupt' : null
  return (
    <section
      ref={bar}
      aria-label={t('talk.aria')}
      className="my-2 flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 rounded-[1.5rem] border border-ink/30 bg-sheet p-3"
      onKeyDown={(e) => e.key === 'Escape' && endTalk()}
    >
      <Orb live={step === 'listening' || step === 'hearing'} />
      <div className="min-w-0 flex-[1_1_10rem]">
        <p role="status" className="t-ui text-ink">
          {t(step === 'starting' ? 'voice.starting' : `talk.${step}`)}
        </p>
        <p className="t-note">
          {view.card ? t('talk.card') : step !== 'starting' && t(`talk.${step}.hint`)}
        </p>
      </div>
      <span className="ml-auto flex gap-2">
        {act && (
          <Button type="button" variant="outline" onClick={tapTalk}>
            {t(act)}
          </Button>
        )}
        <Button type="button" autoFocus onClick={endTalk}>
          {t('talk.end')}
        </Button>
      </span>
    </section>
  )
}
