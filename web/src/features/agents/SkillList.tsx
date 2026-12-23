import { useRef, useState } from 'react'
import { ConfirmButton } from '@/components/ConfirmButton'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { Kicker } from '@/components/type/Kicker'
import { Button } from '@/components/ui/button'
import { type Skill, useDeleteSkill, usePatchSkill, useSkills } from './api'
import {
  downloadText,
  parseSkillMd,
  SKILL_CAP,
  SKILL_FILE_MAX,
  skillFileProblem,
  skillToMd,
  type SkillDraft,
} from './lib'
import { useAgentsText, type AgentsKey } from './messages'
import { SkillEditor } from './SkillEditor'
import { SkillError } from './SkillError'

/** The skills of one agent, or (`agentId` null) the ones every agent follows. For an agent the
 *  "all agents" skills show too, read-only (they are edited on the Agents screen). */
export function SkillList({ agentId }: { agentId: string | null }) {
  const t = useAgentsText()
  const skills = useSkills()
  const [editing, setEditing] = useState<Skill | 'new' | null>(null)
  const files = useSkillFiles()
  const all = skills.data ?? []
  const mine = all.filter((s) => s.agent_id === agentId)
  const shared = agentId ? all.filter((s) => s.agent_id === null) : []
  const on = mine.filter((s) => s.enabled).length
  const bare = !agentId && mine.length === 0 // nothing shared yet: the title and the buttons say enough
  const max = agentId ? SKILL_CAP.agent : SKILL_CAP.all
  return (
    <section
      aria-labelledby={`skills-${agentId ?? 'all'}`}
      className="space-y-3"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault()
        void files.read([...e.dataTransfer.files])
      }}
    >
      <Kicker>
        <span id={`skills-${agentId ?? 'all'}`}>
          {agentId ? t('agents.skills_title') : t('agents.skills_all_title')}
        </span>
      </Kicker>
      {skills.error ? (
        <ErrorMessage error={skills.error} />
      ) : skills.isPending ? (
        <ListSkeleton rows={2} />
      ) : (
        <>
          {!bare && (
            <p className="t-ui text-soft" role="status">
              {t('agents.skills_counter', { n: on, max })}
            </p>
          )}
          {agentId && mine.length === 0 && !editing && (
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
          {files.problems.map((p) => (
            <p key={p} role="alert" className="t-ui text-vermilion">
              {p}
            </p>
          ))}
          {files.queue.length > 0 ? (
            <SkillEditor
              key={files.queue[0].key}
              skill={null}
              agentId={agentId}
              room={on < max}
              draft={files.queue[0]}
              progress={t('agents.skills_import_progress', {
                n: files.total - files.queue.length + 1,
                m: files.total,
                name: files.queue[0].file,
              })}
              onSkip={files.queue.length > 1 ? files.next : undefined}
              onDone={files.next}
              onCancel={files.clear}
            />
          ) : editing ? (
            <SkillEditor
              key={editing === 'new' ? 'new' : editing.id}
              skill={editing === 'new' ? null : editing}
              agentId={agentId}
              room={on < max}
              onDone={() => setEditing(null)}
            />
          ) : (
            <AddRow onAdd={() => setEditing('new')} onFiles={files.read} />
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
            <Button
              variant="outline"
              size="sm"
              aria-label={`${t('agents.skills_export')}: ${s.name}`}
              onClick={() => downloadText(`${s.name}.md`, skillToMd(s))}
            >
              {t('agents.skills_export')}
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

type Queued = SkillDraft & { key: string; file: string }

/** The files picked or dropped: read as text, the readable ones wait in a queue (one editor at a
 *  time), the others give a plain sentence. Nothing is saved here; the person presses Save. */
function useSkillFiles() {
  const t = useAgentsText()
  const [queue, setQueue] = useState<Queued[]>([])
  const [total, setTotal] = useState(0)
  const [problems, setProblems] = useState<string[]>([])
  const read = async (list: File[]) => {
    const found: Queued[] = []
    const bad: string[] = []
    for (const [i, f] of list.entries()) {
      const text = f.size > SKILL_FILE_MAX ? '' : await f.text()
      const why = skillFileProblem(f.size, text)
      const draft = why ? null : parseSkillMd(text, f.name)
      if (draft?.instructions && draft.name) {
        found.push({ ...draft, key: `${i}-${f.name}`, file: f.name })
      } else {
        bad.push(t(`agents.skills_import_${why ?? 'empty'}` as AgentsKey, { name: f.name }))
      }
    }
    setProblems(bad)
    setQueue(found)
    setTotal(found.length)
  }
  return {
    queue,
    total,
    problems,
    read,
    next: () => setQueue((q) => q.slice(1)),
    clear: () => setQueue([]),
  }
}

/** "Add a skill" and "Import from a .md file" (the real input stays hidden, named for screen readers). */
function AddRow({ onAdd, onFiles }: { onAdd: () => void; onFiles: (f: File[]) => void }) {
  const t = useAgentsText()
  const input = useRef<HTMLInputElement>(null)
  return (
    <div className="flex flex-wrap gap-3">
      <Button variant="outline" onClick={onAdd}>
        {t('agents.skills_add')}
      </Button>
      <Button variant="outline" onClick={() => input.current?.click()}>
        {t('agents.skills_import')}
      </Button>
      <input
        ref={input}
        type="file"
        hidden
        multiple
        accept=".md,.markdown,text/markdown,text/plain"
        aria-label={t('agents.skills_import_files')}
        onChange={(e) => {
          onFiles([...(e.target.files ?? [])])
          e.target.value = '' // the same file again still fires onChange
        }}
      />
    </div>
  )
}
