import { Link } from 'react-router'
import { useT } from '@/i18n'
import { fixOf } from '@/lib/fixes'
import { describeError } from '@/lib/problem'
import { Notice } from './Notice'
import { Button } from './ui/button'

const LINK = 'font-medium text-vermilion underline'

/** Renders nothing when `error` is empty. The one way an API error reaches the user: a notice over
 *  the page (no block moves) with a safe message + request id, announced as an alert; a click on
 *  it says how to fix it. */
export function ErrorMessage({
  error,
  text,
}: {
  error: unknown | null | undefined
  /** The words of a screen that knows this error better. */
  text?: string
}) {
  const t = useT()
  if (!error) return null
  const fix = fixOf(error)
  const { code, detail } = error as { code?: string; detail?: string }
  return (
    <Notice
      id={`${code ?? ''}|${detail ?? ''}`} // not the request id: each block's request has its own
      alert
      open={fix === 'cv'}
      fix={
        <>
          <p>{t(`fix.${fix}`)}</p>
          {fix === 'cv' && (
            <Link to="/profile" className={LINK}>
              {t('err.upload_cv')}
            </Link>
          )}
          {fix === 'connect' && (
            <Link to="/tools" className={LINK}>
              {t('fix.open_tools')}
            </Link>
          )}
          {(fix === 'reload' || fix === 'general') && (
            <Button size="sm" variant="outline" onClick={() => window.location.reload()}>
              {t('err.reload')}
            </Button>
          )}
        </>
      }
    >
      {text ?? describeError(error)}
    </Notice>
  )
}
