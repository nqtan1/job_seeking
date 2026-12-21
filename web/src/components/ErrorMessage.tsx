import { CircleAlert } from 'lucide-react'
import { Link } from 'react-router'
import { useT } from '@/i18n'
import { describeError } from '@/lib/problem'

/** Renders nothing when `error` is empty. The one way an API error reaches the user: safe message + request id, announced as an alert. */
export function ErrorMessage({ error }: { error: unknown | null | undefined }) {
  const t = useT()
  if (!error) return null
  return (
    <p
      role="alert"
      className="flex items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive"
    >
      <CircleAlert className="mt-0.5 size-4 shrink-0" />
      <span>
        {describeError(error)}
        {(error as { code?: string }).code === 'cv_required' && (
          <>
            {' '}
            <Link to="/profile" className="font-medium underline">
              {t('err.upload_cv')}
            </Link>
          </>
        )}
      </span>
    </p>
  )
}
