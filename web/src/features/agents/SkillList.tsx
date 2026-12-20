import { useState } from 'react'
import { ConfirmButton } from '@/components/ConfirmButton'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { Kicker } from '@/components/type/Kicker'
import { Button } from '@/components/ui/button'
import { type Skill, useDeleteSkill, usePatchSkill, useSkills } from './api'
import { SKILL_CAP } from './lib'
import { useAgentsText } from './messages'
import { SkillEditor } from './SkillEditor'
import { SkillError } from './SkillError'

/** The skills of one agent, or (`agentId` null) the ones every agent follows. For an agent the
 *  "all agents" skills show too, read-only (they are edited on the Agents screen). */
export function SkillList({ agentId }: { agentId: string | null }) {
  const t = useAgentsText()
  const skills = useSkills()
  const [editing, setEditing] = useState<Skill | 'new' | null>(null)
  const all = skills.data ?? []
  const mine = all.filter((s) => s.agent_id === agentId)
  const shared = agentId ? all.filter((s) => s.agent_id === null) : []
  const on = mine.filter((s) => s.enabled).length
  const max = agentId ? SKILL_CAP.agent : SKILL_CAP.all
  return (
    <section aria-labelledby={`skills-${agentId ?? 'all'}`} className="space-y-3">
      <Kicker>
        <span id={`skills-${agentId ?? 'all'}`}>
          {agentId ? t('agents.skills_title') : t('agents.skills_all_title')}
        </span>
      </Kicker>
      <p className="t-note">{t('agents.skills_note')}</p>
      {skills.error ? (
        <ErrorMessage error={skills.error} />
      ) : skills.isPending ? (
        <ListSkeleton rows={2} />
      ) : (
        <>
          <p className="t-ui text-soft" role="status">
            {t('agents.skills_counter', { n: on, max })}
          </p>
          {mine.length === 0 && !editing && (
            <p className="t-ui text-soft">{t('agents.skills_empty')}</p>
          )}
          <ul className="divide-y divide-rule border-y border-rule empty:hidden">
            {mine.map((s) => (
              <SkillRow key={s.id} skill={s} onEdit={() => setEditing(s)} />
            ))}
          </ul>
          {shared.length > 0 && (
            <>
              <p className="t-ui text-soft">{t('agents.skills_all_note')}</p>
              <ul className="divide-y divide-rule border-y border-rule">
                {shared.map((s) => (
                  <SkillRow key={s.id} skill={s} />
                ))}
              </ul>
            </>
          )}
          {editing ? (
            <SkillEditor
              key={editing === 'new' ? 'new' : editing.id}
              skill={editing === 'new' ? null : editing}
              agentId={agentId}
              room={on < max}
              onDone={() => setEditing(null)}
            />
          ) : (
            <Button variant="outline" onClick={() => setEditing('new')}>
              {t('agents.skills_add')}
            </Button>
          )}
        </>
      )}
    </section>
  )
}

/** One skill: name, on/off, and (unless read-only) edit and delete after a confirm. */
function SkillRow({ skill: s, onEdit }: { skill: Skill; onEdit?: () => void }) {
  const t = useAgentsText()
  const patch = usePatchSkill()
  const del = useDeleteSkill()
  return (
    <li className="space-y-1 py-2">
      <div className="flex flex-wrap items-center gap-3">
        <span className="t-body min-w-0 flex-1 font-semibold break-words">
          {s.name}
          {!onEdit && <span className="t-caps ml-2 text-soft">{t('agents.skills_all_tag')}</span>}
        </span>
        {onEdit ? (
          <>
            <Button
              variant="outline"
              size="sm"
              aria-pressed={s.enabled}
              aria-label={`${s.name}: ${t('agents.skills_on')}`}
              loading={patch.isPending}
              onClick={() => patch.mutate({ id: s.id, enabled: !s.enabled })}
            >
              {s.enabled ? t('agents.skills_on') : t('agents.skills_off')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              aria-label={`${t('agents.skills_edit')}: ${s.name}`}
              onClick={onEdit}
            >
              {t('agents.skills_edit')}
            </Button>
            <ConfirmButton
              label={t('agents.skills_delete')}
              confirmLabel={t('agents.skills_delete_confirm')}
              aria-label={`${t('agents.skills_delete')}: ${s.name}`}
              pending={del.isPending}
              onConfirm={(reset) => del.mutate(s.id, { onSettled: reset })}
            />
          </>
        ) : (
          <span className="t-ui text-soft">
            {s.enabled ? t('agents.skills_on') : t('agents.skills_off')}
          </span>
        )}
      </div>
      <p className="t-ui line-clamp-2 text-soft">{s.instructions}</p>
      <SkillError error={patch.error ?? del.error} />
    </li>
  )
}
