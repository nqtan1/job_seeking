import { useEffect, useRef, useState } from 'react'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { unsaved, useSaveOwnWords } from './api'
import { OWN_WORDS_MAX } from './lib'
import { useDiaryText } from './messages'

const PAUSE_MS = 800

/** The person's own words: saved after a pause, on leaving the field and on leaving the page. What
 *  is typed is never replaced by what the server sends back, and is still here if a save failed
 *  while they were on another page. */
export function OwnWords({ id, initial }: { id: string; initial: string }) {
  const t = useDiaryText()
  const [text, setText] = useState(() => unsaved.get(id) ?? initial)
  const [saved, setSaved] = useState(initial)
  const [known, setKnown] = useState(initial)
  const save = useSaveOwnWords(id)
  const sent = useRef(initial) // the last text handed to the server
  const dirty = text !== saved
  // written on another device since: shown, unless something is being typed here
  if (initial !== known) {
    setKnown(initial)
    if (!dirty) {
      setText(initial)
      setSaved(initial)
    }
  }
  const { mutate } = save
  const flush = useRef(() => {})
  useEffect(() => {
    if (!dirty) sent.current = saved
    flush.current = () => {
      if (text === sent.current) return
      sent.current = text
      mutate(text, {
        onSuccess: () => setSaved(text),
        onError: () => {
          sent.current = saved // the next pause or blur tries again
        },
      })
    }
  })
  useEffect(() => {
    const timer = setTimeout(() => flush.current(), PAUSE_MS)
    return () => clearTimeout(timer)
  }, [text])
  useEffect(() => () => flush.current(), [])
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])
  const failed = dirty && save.isError
  return (
    <section aria-labelledby="diary-own" className="space-y-2">
      <h3 id="diary-own" className="t-caps">
        {t('diary.own')}
      </h3>
      <Textarea
        aria-labelledby="diary-own"
        aria-describedby="diary-own-hint"
        maxLength={OWN_WORDS_MAX}
        rows={5}
        value={text}
        onChange={(e) => {
          unsaved.set(id, e.target.value)
          setText(e.target.value)
        }}
        onBlur={() => flush.current()}
      />
      <p id="diary-own-hint" className="t-note">
        {t('diary.own_hint')}
      </p>
      <div className="flex items-center gap-2">
        <p role="status" className={failed ? 't-ui text-destructive' : 't-ui text-soft'}>
          {t(failed ? 'diary.own_failed' : dirty ? 'diary.own_pending' : 'diary.own_saved')}
        </p>
        {failed && (
          <Button size="sm" variant="outline" onClick={() => flush.current()}>
            {t('diary.save_again')}
          </Button>
        )}
      </div>
      <ErrorMessage error={save.error} />
    </section>
  )
}
