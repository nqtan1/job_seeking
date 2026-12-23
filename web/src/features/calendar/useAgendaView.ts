import { useSearchState } from '@/lib/useSearchState'
import { parseDay, VIEWS, type View } from './lib'

/** The agenda's view and day, from the address. Today reads the view too: week and month take the
 *  full width. Every change is a view transition, so the blocks glide to their new place. */
export function useAgendaView() {
  const [s, set] = useSearchState(['view', 'date'] as const)
  const view: View = VIEWS.find((v) => v === s.view) ?? 'day'
  return {
    view,
    anchor: parseDay(s.date),
    set: (patch: { view?: string; date?: string }) => set(patch, { viewTransition: true }),
  }
}
