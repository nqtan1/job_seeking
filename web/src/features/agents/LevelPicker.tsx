import { useState } from 'react'
import type { Level } from '@/components/agent/lib'
import { useAgentText } from '@/components/agent/messages'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Button } from '@/components/ui/button'
import { toast } from '@/lib/toast'
import { cn } from 'cn'
import { useSetLevel } from './api'
import { useAgentsText } from './messages'

const LEVELS: Level[] = [0, 1, 2, 3, 4]

/** A0-A4, one sentence each; the chosen level is saved by the button (arrow keys only move the
 *  choice, so walking through the levels never asks for a sign-in). */
export function LevelPicker({ id, level }: { id: string; level: Level }) {
  const t = useAgentsText()
  const words = useAgentText()
  const [pick, setPick] = useState<Level>(level)
  const save = useSetLevel(id)
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault()
        save.mutate(pick, { onSuccess: () => toast(t('agents.level_saved')) })
      }}
    >
      <fieldset className="space-y-1">
        <legend className="t-caps text-soft">{t('agents.level_title')}</legend>
        {LEVELS.map((n) => (
          <label
            key={n}
            className={cn(
              'flex min-h-11 items-start gap-3 rounded-(--control-radius) px-2 py-2',
              pick === n && 'bg-sheet',
            )}
          >
            <input
              type="radio"
              name={`level-${id}`}
              value={n}
              checked={pick === n}
              onChange={() => setPick(n)}
              className="mt-1 size-4 accent-vermilion"
            />
            <span className="min-w-0">
              <span className="t-body font-semibold">
                <b className="font-mono">A{n}</b> {words(`agent.level.${n}`)}
              </span>
              <span className="t-ui block text-soft">{t(`agents.level.${n}`)}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {pick === 4 && level !== 4 && <p className="t-ui text-soft">{t('agents.level_a4_note')}</p>}
      <ErrorMessage error={save.error} />
      <Button type="submit" disabled={pick === level} loading={save.isPending}>
        {t('agents.level_set')}
      </Button>
    </form>
  )
}
