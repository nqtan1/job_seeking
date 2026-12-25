import { useEffect, useRef } from 'react'
import { Link, useLoaderData, useNavigate } from 'react-router'
import { Spinner } from '@/components/Spinner'
import { toast } from '@/lib/toast'
import { useFinishGoogle, useFinishService } from './api'
import type { takeAnswer } from './lib'
import { useToolsText, type ToolsKey } from './messages'
import { ReasonError } from './StateText'

const GOOGLE = {
  done: 'tools.google_done',
  failed: 'tools.google_failed',
  wait: 'tools.google_return',
} as const
const SERVICE = {
  done: 'tools.svc.done',
  failed: 'tools.svc.failed',
  wait: 'tools.svc.return',
} as const
type Finish = {
  mutate: (
    a: { code: string; state: string; iss: string | null },
    o: { onSuccess: () => void },
  ) => void
  error: unknown
}

export function GoogleReturnPage() {
  const { mutate, error } = useFinishGoogle()
  return <ReturnPage finish={{ mutate, error }} to="google" said={GOOGLE} />
}

export function ServiceReturnPage() {
  const { mutate, error } = useFinishService()
  return <ReturnPage finish={{ mutate, error }} to="mcp" said={SERVICE} />
}

/** `/connections/google` and `/connections/app`: where the person is sent back after signing in there.
 *  The loader (`takeAnswer`) has already removed `code` and `state` from the address bar; this page
 *  posts them once, then goes to the Tools screen. */
function ReturnPage({
  finish,
  to,
  said,
}: {
  finish: Finish
  to: string
  said: Record<'done' | 'failed' | 'wait', ToolsKey>
}) {
  const t = useToolsText()
  const home = `/tools?connect=${to}`
  const answer = useLoaderData<typeof takeAnswer>()
  const navigate = useNavigate()
  const sent = useRef(false) // StrictMode runs effects twice: a code works only once
  const { mutate } = finish
  useEffect(() => {
    if (sent.current || !answer) return
    sent.current = true
    mutate(answer, {
      onSuccess: () => {
        toast(t(said.done))
        void navigate(home, { replace: true })
      },
    })
  }, [answer, mutate, navigate, t, home, said])
  const back = (
    <Link to={home} className="t-ui font-semibold text-vermilion underline">
      {t('tools.back')}
    </Link>
  )
  if (!answer)
    return (
      <div className="space-y-3">
        <p role="alert" className="t-body">
          {t(said.failed)}
        </p>
        {back}
      </div>
    )
  return (
    <div className="space-y-3">
      {finish.error ? (
        <>
          <p className="t-body">{t(said.failed)}</p>
          <ReasonError error={finish.error} />
          {back}
        </>
      ) : (
        <p role="status" className="t-body flex items-center gap-2">
          <Spinner /> {t(said.wait)}
        </p>
      )}
    </div>
  )
}
