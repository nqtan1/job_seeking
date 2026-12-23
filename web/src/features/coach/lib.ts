import { useEffect, useState } from 'react'
import type { useMessages } from './api'

const XL = '(min-width: 1280px)'
const wideNow = () => window.matchMedia?.(XL).matches === true

/** True from the xl breakpoint: the chat list sits beside the chat; below it, it is a drawer. */
export function useWide() {
  const [wide, setWide] = useState(wideNow)
  useEffect(() => {
    const m = window.matchMedia?.(XL)
    if (!m) return
    const on = () => setWide(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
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
