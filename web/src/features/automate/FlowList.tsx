import { Link } from 'react-router'
import { useState } from 'react'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { cn } from 'cn'
import { useCreateFlow, useFlows } from './api'
import { blankLine, graphOf } from './lib'
import { useAutomateText } from './messages'

/** The flows, the chosen one marked, and a new flow by its name (it starts with no step). */
export function FlowList({ chosen, onPick }: { chosen: string; onPick: (id: string) => void }) {
  const t = useAutomateText()
  const flows = useFlows()
  const create = useCreateFlow()
  const [name, setName] = useState('')
  const list = (flows.data ?? []).filter((f) => !f.archived)
  return (
    <nav aria-label={t('a.flows')} className="space-y-4">
      {flows.error ? (
        <ErrorMessage error={flows.error} />
      ) : flows.isPending ? (
        <ListSkeleton />
      ) : list.length === 0 ? (
        <p className="t-note">{t('a.empty')}</p>
      ) : (
        <ul className="divide-y divide-rule border-y border-ink">
          {list.map((f) => (
            <li key={f.id}>
              <button
                type="button"
                aria-current={f.id === chosen || undefined}
                onClick={() => onPick(f.id)}
                className={cn(
                  't-body min-h-11 w-full px-2 text-left font-semibold outline-offset-2 focus-visible:outline-2 focus-visible:outline-vermilion',
                  f.id === chosen && 'bg-sheet shadow-[inset_2px_0_0_var(--vermilion)]',
                )}
              >
                {f.name}
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault()
          const line = blankLine({ input: t('a.input_label'), output: t('a.output_label') })
          create.mutate(
            { name: name.trim(), graph: graphOf(line, [], new Map()) },
            { onSuccess: (f) => (setName(''), onPick(f.id)) },
          )
        }}
      >
        <Label htmlFor="automate-new">{t('a.new_name')}</Label>
        <Input
          id="automate-new"
          value={name}
          maxLength={80}
          onChange={(e) => setName(e.target.value)}
        />
        <Button type="submit" variant="outline" disabled={!name.trim()} loading={create.isPending}>
          {t('a.new')}
        </Button>
        <ErrorMessage error={create.error} />
      </form>
      <Link
        to="/automate/ready-made"
        className="t-ui inline-flex min-h-11 items-center rounded-(--control-radius) text-vermilion underline underline-offset-2 outline-offset-2 focus-visible:outline-2 focus-visible:outline-vermilion"
      >
        {t('a.ready_made')}
      </Link>
    </nav>
  )
}
