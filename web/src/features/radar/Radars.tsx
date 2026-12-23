import { useQueryClient } from '@tanstack/react-query'
import { Radar } from 'lucide-react'
import { useEffect } from 'react'
import { placesLabel } from '@/lib/regions'
import { ConfirmButton } from '@/components/ConfirmButton'
import { EmptyState } from '@/components/EmptyState'
import { ErrorMessage } from '@/components/ErrorMessage'
import { StatusBadge } from '@/components/StatusBadge'
import { Button } from '@/components/ui/button'
import { useProfile } from '@/features/candidate/api'
import { useT } from '@/i18n'
import { useTask } from '@/lib/api/tasks'
import {
  REFRESH_AFTER_RUN,
  useCreateSearch,
  useDeleteSearch,
  useRunSearch,
  useToggleSearch,
  type Search,
} from './api'
import { RadarForm } from './RadarForm'

const PAUSE_LABEL = {
  consent: 'radar.pause.consent',
  inactive: 'radar.pause.inactive',
  failures: 'radar.pause.failures',
} as const

/** One radar on one line: what it looks for, daily on/off, run now, edit. */
export function RadarRow({
  search,
  editing,
  onEdit,
}: {
  search: Search
  editing: boolean
  onEdit: () => void
}) {
  const t = useT()
  const run = useRunSearch()
  const task = useTask(run.data?.task_id)
  const toggle = useToggleSearch()
  const qc = useQueryClient()
  const status = task.data?.status
  const running = run.isPending || status === 'queued'
  useEffect(() => {
    if (status === 'done' || status === 'failed')
      REFRESH_AFTER_RUN.forEach((queryKey) => qc.invalidateQueries({ queryKey }))
  }, [status, qc])
  return (
    <li className="border-b py-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <div className="min-w-0 flex-[1_1_16rem]">
          <p className="flex items-center gap-2 text-sm font-medium">
            <span className="truncate">{search.name}</span>
            {search.paused_reason && (
              <StatusBadge tone="warning">
                {t('radar.paused', { reason: t(PAUSE_LABEL[search.paused_reason]) })}
              </StatusBadge>
            )}
          </p>
          <p className="text-xs text-muted-foreground">
            {[search.query, placesLabel(search.department), search.contract_type]
              .filter(Boolean)
              .join(' · ')}{' '}
            · {t('radar.card.summary', { score: search.min_score, limit: search.daily_limit })}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1 text-xs pointer-coarse:min-h-11">
            <input
              type="checkbox"
              className="pointer-coarse:size-5"
              checked={search.enabled}
              disabled={toggle.isPending}
              onChange={(e) => toggle.mutate({ id: search.id, enabled: e.target.checked })}
            />
            {t('radar.card.daily')}
          </label>
          <Button
            size="sm"
            variant="outline"
            loading={running}
            onClick={() => run.mutate(search.id)}
          >
            {running ? t('radar.card.searching') : t('radar.card.run_now')}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            aria-label={t('radar.card.edit_aria', { name: search.name })}
            aria-expanded={editing}
            onClick={onEdit}
          >
            {t('radar.card.edit')}
          </Button>
        </div>
      </div>
      <ErrorMessage error={run.error ?? toggle.error} />
      {status === 'failed' && (
        <p role="alert" className="text-sm text-destructive">
          {t('radar.card.failed')}
        </p>
      )}
    </li>
  )
}

/** Side pane: a new radar, or an existing one with its delete button. */
export function RadarEditor({ search, onDone }: { search?: Search; onDone: () => void }) {
  const t = useT()
  const del = useDeleteSearch()
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold tracking-tight">
          {search ? t('radar.card.edit_aria', { name: search.name }) : t('radar.page.new_radar')}
        </h2>
        {search && (
          <ConfirmButton
            label={t('radar.card.delete')}
            aria-label={t('radar.card.delete_aria', { name: search.name })}
            confirmLabel={t('radar.card.delete_confirm')}
            cancelLabel={t('radar.f.cancel')}
            pending={del.isPending}
            onConfirm={(reset) => del.mutate(search.id, { onSuccess: onDone, onSettled: reset })}
          />
        )}
      </div>
      <ErrorMessage error={del.error} />
      <RadarForm search={search} onDone={onDone} />
    </div>
  )
}

/** No radar yet: one click starts a first radar from the user's own CV. */
export function FirstRadar() {
  const t = useT()
  const profile = useProfile()
  const create = useCreateSearch()
  const title = profile.data?.data.experiences?.[0]?.job_title
  return (
    <>
      <EmptyState
        icon={Radar}
        title={t('radar.s.none')}
        description={title && t('radar.starter', { title })}
        action={
          title && (
            <Button
              disabled={create.isPending}
              onClick={() =>
                create.mutate({
                  name: title,
                  query: title,
                  min_score: 70,
                  daily_limit: 5,
                  enabled: true,
                })
              }
            >
              {t('radar.starter_btn')}
            </Button>
          )
        }
      />
      {create.isError && <ErrorMessage error={create.error} />}
    </>
  )
}
