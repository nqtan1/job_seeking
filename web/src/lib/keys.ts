import type { KeyboardEvent } from 'react'

/** Enter sends, Shift+Enter adds a line. Not while an input method (Vietnamese, Japanese...) composes a
 *  word, and not on a touch screen: its keyboard has no Shift+Enter, so Enter adds a line, Send sends. */
export const sendsMessage = (e: KeyboardEvent) =>
  e.key === 'Enter' &&
  !e.shiftKey &&
  !e.nativeEvent.isComposing &&
  !window.matchMedia?.('(pointer: coarse)').matches
