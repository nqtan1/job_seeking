import { useEffect, useRef } from 'react'
import type { Source } from './api'

/** Where a source is: its title, else the page's host, else the address. */
export function sourceName(s: Source): string {
  if (s.title) return s.title
  try {
    return new URL(s.url ?? '').host
  } catch {
    return s.url ?? ''
  }
}

/** The paper fits the screen: up to 560 px, at most 70% of the window's height. */
export const readerHeight = () => Math.min(560, Math.round(window.innerHeight * 0.7))

/** Chat-app scrolling: when `signal` changes, bring the end of the thread into view, but only if
 *  the person was already near it (never yank them away from older messages). */
export function useStickToEnd(signal: number) {
  const end = useRef<HTMLDivElement>(null)
  const near = useRef(true)
  useEffect(() => {
    const onScroll = () => {
      near.current = (end.current?.getBoundingClientRect().top ?? 0) < window.innerHeight + 160
    }
    document.addEventListener('scroll', onScroll, true) // the page scrolls in <main>, scroll does not bubble
    return () => document.removeEventListener('scroll', onScroll, true)
  }, [])
  useEffect(() => {
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (near.current)
      end.current?.scrollIntoView?.({ block: 'end', behavior: still ? 'instant' : 'smooth' })
  }, [signal])
  return end
}

/** The sources sit beside the thread on a wide screen; on a phone the conversation comes first. */
export const wideNow = () => window.matchMedia?.('(min-width: 1280px)').matches !== false
