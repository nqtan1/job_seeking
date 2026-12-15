import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { api } from '@/lib/api/client'
import type { components } from '@/lib/api/schema'

type StepEvent = components['schemas']['StepEvent']
export type Why = 'used' | 'full' | 'failed' // why a recorded run is shown
export type Shown = { events: StepEvent[]; risk: string; signs: string[]; why?: Why }
export const RISKS = ['low', 'medium', 'high'] as const

/** A real run of the red-flag checker on the sample ad, replayed when the live try is off,
 *  full, failing or already used (ADR 0047). Its signs are message keys, shown in the UI language. */
export const RECORDED_EVENTS: StepEvent[] = [
  { at: 0, kind: 'plan', status: 'done', ms: 1400 },
  { at: 1.4, kind: 'tool', tool: 'web_search', status: 'done', ms: 3100 },
  { at: 4.5, kind: 'answer', status: 'done', ms: 2600 },
]
export const RECORDED_RISK = 'high' as const
export const RECORDED_SIGNS = [
  'landing.try.rec.1',
  'landing.try.rec.2',
  'landing.try.rec.3',
] as const

/** Which public offers are on (free try, Results). Unknown (loading, failed) counts as off, so
 *  the page never promises a try that is not there. */
export function useDemoStatus() {
  const { data } = useQuery({
    queryKey: ['demo-status'],
    queryFn: async () => (await api.GET('/api/v1/demo/status')).data ?? null,
    staleTime: Infinity,
  })
  return { tryable: !!data?.enabled, results: !!data?.results }
}

export const USED_KEY = 'demo-used' // localStorage: this browser had its one try
export const RESULT_KEY = 'demo-result' // sessionStorage: the result text, saved after sign-up; SessionGuard clears it by this literal

const still = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true

/**
 * A step counter that plays a run: 0..steps, one step every `stepMs`, holds the last one for
 * `holdMs`, then starts over (the hero); `holdMs` null plays once and stops (the free try).
 * Reduced motion: always the last step. A hidden tab pauses it where it is.
 */
export function useLoop(steps: number, stepMs = 700, holdMs: number | null = 3000): number {
  const [calm] = useState(still)
  const [i, setI] = useState(0)
  const [hidden, setHidden] = useState(() => document.hidden)
  useEffect(() => {
    const on = () => setHidden(document.hidden)
    document.addEventListener('visibilitychange', on)
    return () => document.removeEventListener('visibilitychange', on)
  }, [])
  useEffect(() => {
    if (calm || hidden) return
    const end = i >= steps
    const wait = end ? holdMs : stepMs
    if (wait === null) return // played once: stay on the result
    const id = window.setTimeout(() => setI(end ? 0 : i + 1), wait)
    return () => clearTimeout(id)
  }, [i, calm, hidden, steps, stepMs, holdMs])
  return calm ? steps : i
}
