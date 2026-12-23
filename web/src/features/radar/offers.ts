import { useNavigate } from 'react-router'
import { useDecide, useKeepAnyway, useResults, type Result } from './api'

/** Keep, dismiss, review anyway. Used by the page, not the detail: a decided offer leaves its list, and
 *  the detail may be gone before the answer arrives. */
export function useOfferActions(onGone: () => void) {
  const navigate = useNavigate()
  const decide = useDecide()
  const review = useKeepAnyway()
  return {
    pending: decide.isPending || review.isPending,
    errorFor: (id: string) =>
      decide.variables?.id === id ? decide.error : review.variables === id ? review.error : null,
    keep: (r: Result) =>
      decide.mutate(
        { id: r.id, action: 'approve' },
        { onSuccess: () => r.job_id && navigate(`/letters?job=${r.job_id}`) },
      ),
    dismiss: (r: Result) => decide.mutate({ id: r.id, action: 'dismiss' }, { onSuccess: onGone }),
    review: (r: Result) =>
      review.mutate(r.id, { onSuccess: (k) => navigate(`/jobs/${k.job_id}/fit`) }),
  }
}

/** The three lists the page shows, loaded together. */
export function useOffers() {
  const fresh = useResults('new')
  const kept = useResults('approved')
  const skipped = useResults('skipped')
  return {
    fresh: fresh.data ?? [],
    kept: kept.data ?? [],
    skipped: skipped.data ?? [],
    isPending: fresh.isPending || kept.isPending || skipped.isPending,
    error: fresh.error ?? kept.error ?? skipped.error,
  }
}
