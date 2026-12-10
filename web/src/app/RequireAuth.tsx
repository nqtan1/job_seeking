import { lazy, Suspense } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router'
import { useT } from '@/i18n'
import { useAuthUser } from '@/lib/auth'

// Its own chunk: the visitor's page never weighs on the signed-in first load (ADR 0044).
const LandingPage = lazy(() =>
  import('@/features/landing/LandingPage').then((m) => ({ default: m.LandingPage })),
)

export function RequireAuth() {
  const t = useT()
  const user = useAuthUser()
  const location = useLocation()
  const loading = <p className="p-8 text-muted-foreground">{t('app.loading')}</p>
  if (user === undefined) return loading
  if (user === null && location.pathname === '/')
    return (
      <Suspense fallback={loading}>
        <LandingPage />
      </Suspense>
    ) // a signed-out visitor at `/` sees the public page
  if (user === null) return <Navigate to="/signin" replace state={{ from: location }} />
  return <Outlet />
}
