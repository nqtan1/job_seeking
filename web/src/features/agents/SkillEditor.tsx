import { cn } from 'cn'
import { useRef, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import { useI18n } from '@/i18n'
import { toast } from '@/lib/toast'
import { type Skill, useCreateSkill, usePatchSkill } from './api'
import { SKILL_TEXT_MAX, SKILL_NAME_MAX, skillPatch, type SkillDraft } from './lib'
import { useAgentsText } from './messages'
import { SkillError } from './SkillError'
import { STARTERS } from './starters'

const LABEL = 't-caps block text-soft'
const BOX = 'size-4 accent-vermilion'

/** Write or change one skill, in the panel: a new one (optionally from a ready-made start) is the
 *  normal create; an edit sends the version it started from, so a stale copy is refused. */
export function SkillEditor({
  skill,
  agentId,
  room,
  draft,
  progress,
  onSkip,
  onCancel,
  onDone,
}: {
  skill: Skill | null
  agentId: string | null
  room: boolean
  /** A skill read from a file: opens prefilled, even over the limit (Save waits until it fits). */
  draft?: SkillDraft
  /** "File 2 of 3: name" while several files wait. */
  progress?: string
  onSkip?: () => void
  /** Cancel; defaults to `onDone` (a queue of files stops here, a skip goes on). */
  onCancel?: () => void
  onDone: () => void
}) {
  const t = useAgentsText()
  const { lang } = useI18n()
  const create = useCreateSkill()
  const patch = usePatchSkill()
  const busy = useRef(false) // a double click is one request
  const [name, setName] = useState(skill?.name ?? draft?.name ?? '')
  const [text, setText] = useState(skill?.instructions ?? draft?.instructions ?? '')
  const [enabled, setEnabled] = useState(skill?.enabled ?? room)
  const pending = create.isPending || patch.isPending
  const changed =
    !skill ||
    name.trim() !== skill.name ||
    text.trim() !== skill.instructions ||
    enabled !== skill.enabled
  const ok = !!name.trim() && !!text.trim() && text.length <= SKILL_TEXT_MAX && changed && !pending

  const start = (id: string) => {
    const s = STARTERS[lang].find((x) => x.id === id)
    setName(s?.name ?? '')
    setText(s?.instructions ?? '')
  }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!ok || busy.current) return
    busy.current = true
    const n = name.trim()
    const instructions = text.trim()
    const done = {
      onSuccess: () => {
        toast(t('agents.skills_saved'))
        onDone()
      },
      onSettled: () => (busy.current = false),
    }
    if (!skill) {
      create.mutate({ name: n, instructions, agent_id: agentId, enabled }, done)
      return
    }
    patch.mutate(skillPatch(skill, { name: n, instructions, enabled }), done)
  }
  return (
    <form
      onSubmit={submit}
      noValidate
      className="space-y-3 border-t border-dotted border-rule pt-3"
    >
      <p className="t-body font-semibold">
        {skill ? t('agents.skills_edit') : t('agents.skills_add')}
      </p>
      {progress && <p className="t-ui text-soft">{progress}</p>}
      {!skill && !draft && <StartPicker onPick={start} />}
      <Fields name={name} text={text} onName={setName} onText={setText} pastable={!!draft} />
      <EnabledBox checked={enabled} onChange={setEnabled} />
      {draft && !room && <p className="t-ui text-soft">{t('err.skills_active_limit')}</p>}
      <SkillError error={create.error ?? patch.error} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={!ok} loading={pending}>
          {t('agents.skills_save')}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel ?? onDone}>
          {t('agents.skills_cancel')}
        </Button>
        {onSkip && (
          <Button type="button" variant="outline" onClick={onSkip}>
            {t('agents.skills_skip')}
          </Button>
        )}
      </div>
    </form>
  )
}

/** "Start from": a blank skill first, then the ready-made ones in the interface language. */
function StartPicker({ onPick }: { onPick: (id: string) => void }) {
  const t = useAgentsText()
  const { lang } = useI18n()
  return (
    <div>
      <label htmlFor="skill-start" className={LABEL}>
        {t('agents.skills_start')}
      </label>
      <NativeSelect
        id="skill-start"
        className="w-full"
        defaultValue=""
        onChange={(e) => onPick(e.target.value)}
      >
        <NativeSelectOption value="">{t('agents.skills_blank')}</NativeSelectOption>
        {STARTERS[lang].map((s) => (
          <NativeSelectOption key={s.id} value={s.id}>
            {s.name}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </div>
  )
}

function Fields({
  name,
  text,
  onName,
  onText,
  pastable,
}: {
  name: string
  text: string
  onName: (v: string) => void
  onText: (v: string) => void
  pastable: boolean
}) {
  const t = useAgentsText()
  const over = text.length > SKILL_TEXT_MAX
  return (
    <>
      <div>
        <label htmlFor="skill-name" className={LABEL}>
          {t('agents.skills_name')}
        </label>
        <Input
          id="skill-name"
          maxLength={SKILL_NAME_MAX}
          value={name}
          onChange={(e) => onName(e.target.value)}
        />
      </div>
      <div>
        <label htmlFor="skill-text" className={LABEL}>
          {t('agents.skills_text')}
        </label>
        <Textarea
          id="skill-text"
          maxLength={pastable ? undefined : SKILL_TEXT_MAX}
          aria-describedby="skill-count"
          value={text}
          onChange={(e) => onText(e.target.value)}
        />
        <p
          id="skill-count"
          className={cn('t-ui', over ? 'text-vermilion' : 'text-soft')}
          aria-live="polite"
        >
          {over
            ? t('agents.skills_over', {
                n: text.length.toLocaleString(),
                max: SKILL_TEXT_MAX,
                extra: (text.length - SKILL_TEXT_MAX).toLocaleString(),
              })
            : t('agents.skills_count', { n: text.length, max: SKILL_TEXT_MAX })}
        </p>
      </div>
    </>
  )
}

function EnabledBox({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  const t = useAgentsText()
  return (
    <label className="t-body flex min-h-11 items-center gap-2">
      <input
        type="checkbox"
        className={BOX}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      {t('agents.skills_on')}
    </label>
  )
}
