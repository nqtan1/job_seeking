import { useState, type FormEvent, type ReactNode } from 'react'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { useT } from '@/i18n'
import { toast } from '@/lib/toast'
import { toolText } from '@/lib/toolText'
import { useAddPermission, useTools } from './api'
import {
  day,
  grantable,
  PERMISSION_MAX_DAYS,
  type PermissionDraft,
  type PermissionProblem,
  permissionBody,
  permissionProblem,
} from './lib'
import { useAgentsText } from './messages'

const EMPTY = { target: '', cap: '1', expiry: '' }
const LABEL = 't-caps block text-soft'

/** Add a standing permission: tool, target, uses a day (≤ the tool's own limit), end day
 *  (≤ 90 days). Checked here first, so a wrong number never reaches the server. */
export function PermissionForm({ agentId }: { agentId: string }) {
  const t = useAgentsText()
  const tt = useT()
  const tools = (useTools().data ?? []).filter(grantable)
  const add = useAddPermission()
  const [d, setD] = useState<PermissionDraft>({ tool: '', ...EMPTY })
  const [shown, setShown] = useState(false)
  const [today] = useState(() => new Date())
  const draft = { ...d, tool: d.tool || tools[0]?.id || '' }
  const tool = tools.find((x) => x.id === draft.tool)
  const problem = permissionProblem(draft, tool, today)
  const put = (patch: Partial<PermissionDraft>) => setD((x) => ({ ...x, ...patch }))
  const aria = (field: PermissionProblem) => {
    const bad = shown && problem === field
    return {
      id: `perm-${field}`,
      'aria-invalid': bad,
      'aria-describedby': bad ? 'perm-err' : `perm-${field}-hint`,
    }
  }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    setShown(true)
    if (problem) return
    add.mutate(permissionBody(draft, agentId), {
      onSuccess: () => {
        setD({ tool: draft.tool, ...EMPTY })
        setShown(false)
        toast(t('agents.perm_added'))
      },
    })
  }
  if (tools.length === 0) return <p className="t-ui text-soft">{t('agents.perm_no_tools')}</p>
  const max = tool?.daily_cap ?? 1
  return (
    <form
      onSubmit={submit}
      noValidate
      className="space-y-3 border-t border-dotted border-rule pt-3"
    >
      <p className="t-body font-semibold">{t('agents.perm_add')}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="perm-tool" label={t('agents.perm_tool')}>
          <NativeSelect
            id="perm-tool"
            className="w-full"
            value={draft.tool}
            onChange={(e) => put({ tool: e.target.value })}
          >
            {tools.map((x) => (
              <NativeSelectOption key={x.id} value={x.id}>
                {toolText(tt, x.id, 'name')}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </Field>
        <Field id="perm-target" label={t('agents.perm_target')} hint={t('agents.perm_target_hint')}>
          <Input
            {...aria('target')}
            value={draft.target}
            maxLength={320}
            onChange={(e) => put({ target: e.target.value })}
          />
        </Field>
        <Field id="perm-cap" label={t('agents.perm_cap')} hint={t('agents.perm_cap_hint', { max })}>
          <Input
            {...aria('cap')}
            type="number"
            min={1}
            max={max}
            value={draft.cap}
            onChange={(e) => put({ cap: e.target.value })}
          />
        </Field>
        <Field id="perm-expiry" label={t('agents.perm_expiry')} hint={t('agents.perm_expiry_hint')}>
          <Input
            {...aria('expiry')}
            type="date"
            min={day(today, 1)}
            max={day(today, PERMISSION_MAX_DAYS)}
            value={draft.expiry}
            onChange={(e) => put({ expiry: e.target.value })}
          />
        </Field>
      </div>
      {shown && problem && (
        <p id="perm-err" role="alert" className="t-ui text-vermilion">
          {t(`agents.err.${problem}`, { max })}
        </p>
      )}
      <ErrorMessage error={add.error} />
      <Button type="submit" variant="outline" loading={add.isPending}>
        {t('agents.perm_add')}
      </Button>
    </form>
  )
}

function Field({
  id,
  label,
  hint,
  children,
}: {
  id: string
  label: string
  hint?: string
  children: ReactNode
}) {
  return (
    <div>
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      {children}
      {hint && (
        <p id={`${id}-hint`} className="t-ui text-soft">
          {hint}
        </p>
      )}
    </div>
  )
}
