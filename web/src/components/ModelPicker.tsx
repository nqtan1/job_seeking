import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { useT } from '@/i18n'
import type { ModelChoice } from '@/lib/useModelChoice'

/** Which model answers. "Automatic" lets the app choose; hidden when there is nothing to choose. */
export function ModelPicker({ choice, disabled }: { choice: ModelChoice; disabled?: boolean }) {
  const t = useT()
  if (!choice.models.length) return null
  return (
    <NativeSelect
      size="sm"
      aria-label={t('model.label')}
      title={t('model.hint')}
      value={choice.model ?? ''}
      disabled={disabled}
      onChange={(e) => choice.set(e.target.value)}
      className="max-w-52 min-w-0 [&_select]:rounded-full [&_select]:bg-background [&_select]:text-xs"
    >
      <NativeSelectOption value="">{t('model.auto')}</NativeSelectOption>
      {choice.models.map((m) => (
        <NativeSelectOption key={m.id} value={m.id}>
          {`${m.name} · ${t(`model.${m.kind}`)}`}
        </NativeSelectOption>
      ))}
    </NativeSelect>
  )
}
