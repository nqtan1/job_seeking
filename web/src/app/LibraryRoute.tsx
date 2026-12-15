import { Navigate } from 'react-router'
import { LibraryPage } from '@/features/library/LibraryPage'
import { useMe } from '@/features/settings/api'

/** `/library` exists only with `/me.daybook_ui`; without it, back to Home. */
export function LibraryRoute() {
  const me = useMe()
  if (me.isPending) return null
  return me.data?.daybook_ui ? <LibraryPage /> : <Navigate to="/" replace />
}
