import { useEffect, useState } from 'react'
import type { useMessages } from './api'

/** True while the window is at least `min` px wide: from 1280 the pane sits beside the chat, from 640
 *  (an unfolded phone) the chats list does; below, each is a drawer. */
export function useWide(min: number) {
  const query = `(min-width: ${min}px)`
  const [wide, setWide] = useState(() => window.matchMedia?.(query).matches === true)
  useEffect(() => {
    const m = window.matchMedia?.(query)
    if (!m) return
    const on = () => setWide(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [query])
  return wide
}

/** The pane's state in the URL: what it shows, for which answer, and which source / job / run / file. */
export const PANE_KEYS = ['pane', 'msg', 'cite', 'job', 'run', 'file'] as const
export type PaneState = Record<(typeof PANE_KEYS)[number], string>
export type PaneSet = (patch: Partial<PaneState>) => void

type Message = NonNullable<ReturnType<typeof useMessages>['data']>[number]

/** The answer the pane is about: the chosen one, else the last assistant answer. */
export const paneMessage = (all: Message[], id: string) =>
  all.find((m) => m.id === id && m.role === 'assistant') ??
  [...all].reverse().find((m) => m.role === 'assistant' && m.meta)

/** Two citation targets of the context menu are the same source. */
export const sameCite = (a: { c: { uri: string } }, b: { c: { uri: string } }) =>
  a.c.uri === b.c.uri

/** The connection ended before the reply did. */
export class StreamCut extends Error {}

type Stored = { id: string; role: string; content: string }

const squash = (s: string) => s.replace(/\s+/g, ' ').trim()
const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The stored text of what was typed: the server trims it and puts tags (`[CARD_NUMBER]`) in the
 *  place of sensitive data. */
const sameText = (stored: string, typed: string) =>
  new RegExp(
    `^${squash(stored)
      .split(/\[[A-Z_]+\]/)
      .map(literal)
      .join('.+?')}$`,
  ).test(squash(typed))

/** The stored reply to `user`, newer than `before` (the last message known until then). `sure`: the
 *  line was cut while it was answered, so the newest question is ours whatever the server hid in it. */
export function replyTo<T extends Stored>(
  messages: T[],
  user: string,
  before: string | undefined,
  sure = false,
) {
  const known = messages.findIndex((m) => m.id === before)
  for (let i = messages.length - 1; i > Math.max(known, 0); i--) {
    const [asked, reply] = [messages[i - 1], messages[i]]
    if (reply.role !== 'assistant' || asked.role !== 'user') continue
    if (reply.id !== before && (sure || sameText(asked.content, user))) return reply
  }
  return undefined
}

/** Why an answer did not help (the server's list, without `other`: that one is the note alone). */
export const REASONS = ['wrong', 'too_long', 'missed', 'bad_source'] as const
