import { useEffect, useRef } from 'react'
import { Link, useLoaderData, useNavigate } from 'react-router'
import { Spinner } from '@/components/Spinner'
import { toast } from '@/lib/toast'
import { useFinishGoogle } from './api'
import type { takeGoogleAnswer } from './lib'
import { useToolsText } from './messages'
import { ReasonError } from './StateText'

/** `/connections/google`: Google sends the person back here. The loader (`takeGoogleAnswer`) has
 *  already removed `code` and `state` from the address bar; this page posts them once, then goes to
 *  the Tools screen. */
export function GoogleReturnPage() {
  const t = useToolsText()
  const answer = useLoaderData<typeof takeGoogleAnswer>()
  const finish = useFinishGoogle()
  const navigate = useNavigate()
  const sent = useRef(false) // StrictMode runs effects twice: a code works only once
  const { mutate } = finish
  useEffect(() => {
    if (sent.current || !answer) return
    sent.current = true
    mutate(answer, {
      onSuccess: () => {
        toast(t('tools.google_done'))
        void navigate('/tools?connect=google', { replace: true })
      },
    })
  }, [answer, mutate, navigate, t])
  const back = (
    <Link to="/tools?connect=google" className="t-ui font-semibold text-vermilion underline">
      {t('tools.back')}
    </Link>
  )
  if (!answer)
    return (
      <div className="space-y-3">
        <p role="alert" className="t-body">
          {t('tools.google_failed')}
        </p>
        {back}
      </div>
    )
  return (
    <div className="space-y-3">
      {finish.error ? (
        <>
          <p className="t-body">{t('tools.google_failed')}</p>
          <ReasonError error={finish.error} />
          {back}
        </>
      ) : (
        <p role="status" className="t-body flex items-center gap-2">
          <Spinner /> {t('tools.google_return')}
        </p>
      )}
    </div>
  )
}
