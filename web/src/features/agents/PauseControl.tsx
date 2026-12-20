import { ErrorMessage } from '@/components/ErrorMessage'
import { Button } from '@/components/ui/button'
import { toast } from '@/lib/toast'
import { usePause, useTogglePause } from './api'
import { useAgentsText } from './messages'

/** The masthead's stop switch: anyone may pause every agent at once; only an owner resumes (the
 *  API says so, and its answer is shown as it is). */
export function PauseControl() {
  const t = useAgentsText()
  const state = usePause()
  const toggle = useTogglePause()
  if (!state.data) return <ErrorMessage error={state.error} />
  const paused = !!state.data.paused_at
  return (
    <div className="flex max-w-[12rem] flex-col items-end gap-2 md:max-w-sm">
      {paused && (
        <p role="status" className="t-ui text-right font-semibold text-vermilion">
          {t('agents.paused')}
        </p>
      )}
      <Button
        variant={paused ? 'default' : 'outline'}
        loading={toggle.isPending}
        onClick={() =>
          toggle.mutate(!paused, {
            onSuccess: () => toast(t(paused ? 'agents.resumed' : 'agents.paused_done')),
          })
        }
      >
        {t(paused ? 'agents.resume' : 'agents.pause')}
      </Button>
      <ErrorMessage error={toggle.error} />
    </div>
  )
}
