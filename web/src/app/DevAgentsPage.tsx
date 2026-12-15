import { LevelBadge } from '@/components/agent/LevelBadge'
import { PREVIEW_AGENTS } from '@/components/agent/lib'
import { Pip } from '@/components/agent/Pip'
import { ReviewCard } from '@/components/agent/ReviewCard'

/** Dev-only look at the agent components (route exists only in `pnpm dev`). */
export function DevAgentsPage() {
  const noop = () => undefined
  return (
    <div className="space-y-8 p-8">
      <div className="flex flex-wrap gap-6">
        {PREVIEW_AGENTS.map((a) => (
          <Pip key={a.name} spec={a.spec} name={a.name} size={96} />
        ))}
      </div>
      <div className="flex flex-wrap gap-3">
        {([0, 1, 2, 3, 4] as const).map((l) => (
          <LevelBadge key={l} level={l} />
        ))}
      </div>
      <ReviewCard
        title="E-mail to a recruiter"
        summary="Send the cover letter draft to the address you gave."
        onApprove={noop}
        onEdit={noop}
        onReject={noop}
      />
    </div>
  )
}
