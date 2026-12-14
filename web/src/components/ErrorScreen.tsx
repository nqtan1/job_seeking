import { CircleAlert, SearchX } from 'lucide-react'
import { useEffect } from 'react'
import { isRouteErrorResponse, Link, useRouteError } from 'react-router'
import { Button, buttonVariants } from '@/components/ui/button'
import { EmptyState } from '@/components/EmptyState'
import { useT } from '@/i18n'
import { report } from '@/lib/sentry'

/** An address that matches no page: a way back Home, nothing reported. */
function NotFound() {
  const t = useT()
  return (
    <EmptyState
      icon={SearchX}
      title={t('app.not_found')}
      description={t('app.not_found_text')}
      action={
        <Link to="/" className={buttonVariants()}>
          {t('app.go_home')}
        </Link>
      }
    />
  )
}

/** Router `errorElement`: a render or chunk-load error shows this instead of a blank page; an
 *  unknown address (a 404 thrown by the catch-all route) shows Page not found.
 *  `inShell` keeps it inside the layout (the menu stays usable) instead of a full screen. */
export function ErrorScreen({ inShell }: { inShell?: boolean }) {
  const error = useRouteError()
  const t = useT()
  const missing = isRouteErrorResponse(error) && error.status === 404
  const requestId = (error as { request_id?: string } | null)?.request_id
  useEffect(() => {
    if (!missing) report(error, requestId)
  }, [error, requestId, missing])
  const Box = inShell ? 'div' : 'main' // the shell already has its <main>
  return (
    <Box className={inShell ? 'p-4 md:p-8' : 'grid min-h-dvh place-items-center p-4'}>
      {missing ? (
        <NotFound />
      ) : (
        <EmptyState
          icon={CircleAlert}
          title={t('err.crash')}
          description={requestId ? t('err.request_id', { id: requestId }) : undefined}
          action={<Button onClick={() => window.location.reload()}>{t('err.reload')}</Button>}
        />
      )}
    </Box>
  )
}
