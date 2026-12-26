import { Square, Volume2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Button } from '@/components/ui/button'
import { useMe } from '@/lib/me'
import { callProblem, playing } from './lib'
import { useVoiceText } from './messages'

/** Under an answer: hear it, or stop. */
export function Listen({ text }: { text: string }) {
  const t = useVoiceText()
  const enabled = useMe().data?.voice_enabled
  const [on, setOn] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const mine = useRef<(() => void) | null>(null)
  useEffect(() => () => mine.current?.(), [])
  if (!enabled || !window.AudioContext) return null

  const listen = () => {
    playing.stop?.()
    const ctx = new AudioContext() // made and resumed in the click: the iPhone's rule
    void ctx.resume()
    const abort = new AbortController()
    const end = () => {
      if (abort.signal.aborted) return
      abort.abort()
      void ctx.close()
      if (playing.stop === end) playing.stop = null
      setOn(false)
    }
    playing.stop = mine.current = end
    setOn(true)
    setError(null)
    const says = { table: t('voice.table'), math: t('voice.math'), formula: t('voice.formula') }
    void import('./player')
      .then((m) => m.play(ctx, text, says, abort.signal))
      .catch((e: unknown) => {
        if (!abort.signal.aborted) setError(e)
      })
      .finally(end)
  }
  const problem = callProblem(error)
  return (
    <>
      <Button size="xs" variant="ghost" onClick={on ? () => mine.current?.() : listen}>
        {on ? <Square /> : <Volume2 />}
        {t(on ? 'voice.stop' : 'voice.listen')}
      </Button>
      <ErrorMessage error={error} text={problem && t(problem)} />
    </>
  )
}
