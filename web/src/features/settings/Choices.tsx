import type { ReactNode } from 'react'
import { ErrorMessage } from '@/components/ErrorMessage'
import { LANG_NAMES, LANGS, useI18n, useT } from '@/i18n'
import { useTheme } from '@/lib/theme'
import { cn } from 'cn'
import { useSetLanguage } from './api'

const FOCUS =
  'rounded-(--control-radius) outline-offset-2 focus-visible:outline-2 focus-visible:outline-vermilion'

/** A row of words to pick one from: the chosen one is ink and underlined. */
export function Choice<V extends string>(props: {
  label: string
  value: V
  options: readonly { value: V; name: string }[]
  onPick: (v: V) => void
  children?: ReactNode
}) {
  return (
    <div role="group" aria-label={props.label} className="space-y-1">
      <p className="t-ui text-soft">{props.label}</p>
      <div className="flex flex-wrap gap-5">
        {props.options.map((o) => (
          <button
            key={o.value}
            type="button"
            aria-pressed={o.value === props.value}
            onClick={() => props.onPick(o.value)}
            className={cn(
              't-body min-h-11 border-b',
              FOCUS,
              o.value === props.value
                ? 'border-vermilion text-ink'
                : 'border-transparent text-soft',
            )}
          >
            {o.name}
          </button>
        ))}
      </div>
      {props.children}
    </div>
  )
}

export function LanguageChoice() {
  const { lang, t } = useI18n()
  const save = useSetLanguage()
  return (
    <Choice
      label={t('lang.label')}
      value={lang}
      options={LANGS.map((l) => ({ value: l, name: LANG_NAMES[l] }))}
      onPick={(l) => save.mutate(l)}
    >
      <p className="t-note">{t('lang.hint')}</p>
      <ErrorMessage error={save.error} />
    </Choice>
  )
}

export function ThemeChoice() {
  const t = useT()
  const [theme, setTheme] = useTheme()
  return (
    <Choice
      label={t('app.theme')}
      value={theme}
      options={(['system', 'light', 'dark'] as const).map((v) => ({
        value: v,
        name: t(`app.theme_${v}`),
      }))}
      onPick={setTheme}
    />
  )
}
