import { MAX_MESSAGE } from '@/features/coach/link'
import type { Work } from './api'
import type { useWorkText } from './messages'

/** What the chat box opens with to make a finished work repeat: everything the person asked, then
 *  the parts it was split into (those it had to skip are left out). Only a draft: they change the
 *  day and send it, and the Assistant answers with a plan to confirm. */
export function repeatDraft(work: Work, t: ReturnType<typeof useWorkText>) {
  const asked = work.messages.filter((m) => m.role === 'person').map((m) => m.text.trim())
  const parts = (work.sessions[0]?.todo ?? []).filter((i) => i.state === 'done')
  const list = parts.map((i, n) => `${n + 1}. ${i.text}`).join('\n')
  const steps = list && `\n\n${t('work.repeat_parts')}\n${list}`
  const head = `${t('work.repeat_draft')}\n\n`
  // too long for one message: the request goes before its parts
  const request = asked.join('\n').slice(0, MAX_MESSAGE - head.length)
  const whole = head + request + steps
  return whole.length <= MAX_MESSAGE ? whole : head + request
}
