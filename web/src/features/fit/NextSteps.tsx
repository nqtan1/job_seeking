import { Check, FileText, MessageSquare, Mic, TriangleAlert, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link, useNavigate } from 'react-router'
import { ErrorMessage } from '@/components/ErrorMessage'
import { useApply, usePipeline } from '@/features/pipeline/api'
import { useT } from '@/i18n'

const TILE =
  'flex w-full items-center gap-3 rounded-xl border bg-card p-3 text-left hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-60'

/** One next-step tile: a link, or a button when it does something first. */
function Tile(p: {
  icon: LucideIcon
  title: string
  sub: string
  to?: string
  onClick?: () => void
  busy?: boolean
}) {
  const body: ReactNode = (
    <>
      <p.icon className="size-5 shrink-0 text-primary" aria-hidden />
      <span className="min-w-0">
        <span className="block text-sm font-semibold">{p.title}</span>
        <span className="block text-xs text-muted-foreground">{p.sub}</span>
      </span>
    </>
  )
  return p.to ? (
    <Link to={p.to} className={TILE}>
      {body}
    </Link>
  ) : (
    <button type="button" className={TILE} disabled={p.busy} onClick={p.onClick}>
      {body}
    </button>
  )
}

/** Letter, interview prep, Assistant; tracking lives in the header (`ApplyActions`). */
export function NextSteps({ jobId, source }: { jobId: string; source: string }) {
  const t = useT()
  const navigate = useNavigate()
  const pipeline = usePipeline()
  const apply = useApply()
  const letter = pipeline.letters(jobId)[0]
  const app = pipeline.application(jobId)
  // No application yet: prep needs one, so track the job (to apply) first, then open prep.
  const prep = () =>
    apply.mutate(
      {
        jobId,
        status: 'to_apply',
        source: source === 'france_travail' ? 'france_travail' : 'other',
      },
      { onSuccess: (a) => navigate(`/tracker/${a.id}/prep`) },
    )
  return (
    <section aria-label={t('jobs.next_steps')} className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-3">
        <Tile
          icon={FileText}
          title={letter ? t('jobs.act_open_letter') : t('jobs.act_letter')}
          sub={letter ? t('jobs.act_open_letter_sub') : t('jobs.act_letter_sub')}
          to={letter ? `/letters/${letter.id}` : `/letters?job=${jobId}`}
        />
        <Tile
          icon={Mic}
          title={t('jobs.act_prep')}
          sub={t('jobs.act_prep_sub')}
          to={app ? `/tracker/${app.id}/prep` : undefined}
          busy={apply.isPending}
          onClick={prep}
        />
        <Tile
          icon={MessageSquare}
          title={t('jobs.act_ask')}
          sub={t('jobs.act_ask_sub')}
          to={`/chat?job=${jobId}`}
        />
      </div>
      <ErrorMessage error={apply.error} />
    </section>
  )
}

const ICON = { success: Check, warning: TriangleAlert, danger: TriangleAlert }
const COLOR = { success: 'text-success', warning: 'text-warning', danger: 'text-destructive' }

/** A titled card of short points (strengths, gaps, missing requirements); nothing when empty. */
export function Points(p: { title: string; items: string[]; tone: keyof typeof ICON }) {
  const Icon = ICON[p.tone]
  if (p.items.length === 0) return null
  return (
    <section className="space-y-2 rounded-2xl border bg-card p-4 shadow-xs">
      <h3 className="font-semibold">
        {p.title} <span className="font-normal text-muted-foreground">· {p.items.length}</span>
      </h3>
      <ul className="space-y-1.5 text-sm">
        {p.items.map((i) => (
          <li key={i} className="flex gap-2">
            <Icon className={`mt-0.5 size-4 shrink-0 ${COLOR[p.tone]}`} aria-hidden />
            {i}
          </li>
        ))}
      </ul>
    </section>
  )
}
