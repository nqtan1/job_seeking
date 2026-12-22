import { Plus, X } from 'lucide-react'
import { registerMessages, useT } from '@/i18n'
import { helpers } from '@/i18n/messages/helpers'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { freeName, toName } from './graph'

registerMessages(helpers) // the Agents screen uses it too

export type FieldList = { name: string; label: string; required?: boolean }[]

/** Label + name rows: a flow's Start and Result steps, and what an agent takes in. */
export function Fields({
  value,
  onChange,
  max = 6,
  min = 1,
}: {
  value: FieldList
  onChange: (v: FieldList) => void
  max?: number
  min?: number
}) {
  const t = useT()
  return (
    <div tabIndex={-1} className="space-y-2 outline-none">
      {value.map((f, i) => (
        <div key={i} className="flex items-center gap-2">
          <Input
            aria-label={`${t('helpers.input_label')} ${i + 1}`}
            value={f.label}
            maxLength={60}
            onChange={(e) =>
              onChange(value.map((x, k) => (k === i ? { ...x, label: e.target.value } : x)))
            }
          />
          <Input
            aria-label={`${t('helpers.input_name')} ${i + 1}`}
            className="w-28 font-mono text-xs"
            value={f.name}
            maxLength={32}
            onChange={(e) =>
              onChange(value.map((x, k) => (k === i ? { ...x, name: toName(e.target.value) } : x)))
            }
          />
          {value.length > min && (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`${t('helpers.remove')}: ${f.label || f.name}`}
              onClick={(e) => {
                e.currentTarget.parentElement?.parentElement?.focus()
                onChange(value.filter((_, k) => k !== i))
              }}
            >
              <X />
            </Button>
          )}
        </div>
      ))}
      {value.length < max && (
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            onChange([
              ...value,
              {
                name: freeName(
                  'field',
                  value.map((x) => x.name),
                ),
                label: t('helpers.new_input'),
                required: true,
              },
            ])
          }
        >
          <Plus data-icon="inline-start" />
          {t('helpers.add_input')}
        </Button>
      )}
    </div>
  )
}
