import { RotateCcw } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { useT } from '@/i18n'
import { Spinner } from '@/components/Spinner'
import { Button } from '@/components/ui/button'
import { useMe } from '@/features/settings/api'
import type { Step } from './api'
import type { Graph } from './graph'
import { seconds } from './lib'
import { StepEvents } from './StepEvents'
import { ErrorWithHint, Result } from './ui'

type Node = Graph['nodes'][number] | undefined

function StepFailure({
  node,
  code,
  message,
  canResume,
  resuming,
  onResume,
}: {
  node: Node
  code: string | null | undefined
  message: string
  canResume: boolean
  resuming: boolean
  onResume: () => void
}) {
  const t = useT()
  return (
    <div
      role="alert"
      className="space-y-3 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm"
    >
      <ErrorWithHint code={code} message={message} />
      <div className="flex flex-wrap gap-2">
        {node?.type === 'agent' && (
          <Link
            to={`/helpers/${node.agent_id}`}
            className="inline-flex h-8 items-center rounded-lg border bg-background px-2.5 text-sm font-medium hover:bg-muted pointer-coarse:h-11"
          >
            {t('helpers.inspect.edit_helper')}
          </Link>
        )}
        {canResume && (
          <Button size="sm" disabled={resuming} onClick={onResume}>
            {resuming ? <Spinner /> : <RotateCcw data-icon="inline-start" />}
            {t('helpers.run.resume')}
          </Button>
        )}
      </div>
    </div>
  )
}

function PaneTitle({ children }: { children: ReactNode }) {
  return (
    <h4 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
      {children}
    </h4>
  )
}

function Nothing() {
  const t = useT()
  return (
    <p className="rounded-xl bg-muted px-4 py-3 text-sm text-muted-foreground">
      {t('helpers.ui.nothing')}
    </p>
  )
}

/** One step, read top to bottom: Input → What it did (live while it runs) → Output. Every value is
 *  untrusted text and is rendered as text, never as HTML. */
export function StepPanel({
  step: s,
  node,
  title,
  input,
  errText,
  canResume,
  resuming,
  onResume,
}: {
  step: Step
  node: Node
  title: string
  input: Record<string, unknown>
  errText: (code: string | null | undefined) => string
  canResume: boolean
  resuming: boolean
  onResume: () => void
}) {
  const t = useT()
  const events = s.events ?? []
  const admin = useMe().data?.is_admin // the model name is engineer detail
  return (
    <section aria-label={title} className="min-w-0 space-y-3">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="font-semibold">{title}</h3>
        <span className="text-xs text-muted-foreground">
          {t(`helpers.run.status.${s.status}`)}
          {s.latency_ms != null && ` · ${seconds(s.latency_ms)}`}
          {admin && s.model && ` · ${s.model}`}
        </span>
      </header>
      {s.status === 'skipped' && (
        <p className="text-sm text-muted-foreground">{t('helpers.step.skipped_why')}</p>
      )}
      {s.status === 'failed' && (
        <StepFailure
          node={node}
          code={s.error_code}
          message={errText(s.error_code)}
          canResume={canResume}
          resuming={resuming}
          onResume={onResume}
        />
      )}
      {Object.keys(input).length > 0 ? (
        <Result value={input} bare title={<PaneTitle>{t('helpers.monitor.input')}</PaneTitle>} />
      ) : (
        node?.type !== 'input' && (
          <div className="space-y-2">
            <PaneTitle>{t('helpers.monitor.input')}</PaneTitle>
            <Nothing />
          </div>
        )
      )}
      {(node?.type === 'agent' || events.length > 0) && (
        <div className="space-y-2">
          <PaneTitle>
            {t(s.status === 'running' ? 'helpers.events.doing' : 'helpers.events.title')}
          </PaneTitle>
          {events.length > 0 ? (
            <StepEvents events={events} live={s.status === 'running'} />
          ) : (
            <Nothing />
          )}
        </div>
      )}
      {s.output?.kind === 'review' && s.status === 'waiting' ? null : s.output ? ( // shown above
        <Result value={s.output} title={<PaneTitle>{t('helpers.monitor.output')}</PaneTitle>} />
      ) : (
        <div className="space-y-2">
          <PaneTitle>{t('helpers.monitor.output')}</PaneTitle>
          <Nothing />
        </div>
      )}
    </section>
  )
}
