import { History } from 'lucide-react'
import { EmptyState } from '@/components/EmptyState'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Page } from '@/components/Page'
import { Panel } from '@/components/Panel'
import { ListSkeleton } from '@/components/Skeleton'
import { Button } from '@/components/ui/button'
import { useI18n, type Key } from '@/i18n'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { relTime, when } from '@/lib/time'
import { PANEL } from '@/lib/ui'
import { cn } from 'cn'
import { AdminTabs } from './AdminTabs'
import { useAiConsole, useAnswerRatings, useResetAiModel, useSetAiModel } from './api'

const COLS: (Key | '')[] = [
  'admin.ai.col.feature',
  'admin.ai.col.model',
  'admin.ai.col.prompt',
  'admin.ai.col.calls',
  'admin.ai.col.errors',
  'admin.ai.col.avg',
  'admin.ai.col.p95',
  'admin.ai.col.tokens',
  '',
]

/** What runs each AI feature and how it has behaved. Models only; prompts stay in code (ADR 0022). */
export function AdminAiPage() {
  const { t } = useI18n()
  const console_ = useAiConsole()
  const setModel = useSetAiModel()
  const reset = useResetAiModel()
  const choices = Object.entries(console_.data?.allowed_models ?? {}).flatMap(
    ([provider, models]) => models.map((model) => ({ provider, model })),
  )
  return (
    <Page title={t('admin.title')} description={t('admin.ai.description')}>
      <AdminTabs />
      {console_.isPending && <ListSkeleton rows={4} />}
      {console_.isError && <ErrorMessage error={console_.error} />}
      {(setModel.isError || reset.isError) && (
        <ErrorMessage error={setModel.error ?? reset.error} />
      )}
      {console_.data && (
        <>
          {/* Phone: the table scrolls sideways under a sticky feature column. */}
          <div className={cn(PANEL, 'overflow-x-auto p-0')}>
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr className="border-b">
                  {COLS.map((h, i) => (
                    <th
                      key={i}
                      className={cn(
                        'p-3 font-medium whitespace-nowrap',
                        i === 0 && 'sticky left-0 bg-card',
                      )}
                    >
                      {h && t(h)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y">
                {console_.data.features.map((f) => (
                  <FeatureRow
                    key={f.feature}
                    f={f}
                    choices={choices}
                    setModel={setModel}
                    reset={reset}
                  />
                ))}
              </tbody>
            </table>
          </div>
          <Ratings />
          <ChangesList changes={console_.data.changes} />
        </>
      )}
    </Page>
  )
}

type Console = NonNullable<ReturnType<typeof useAiConsole>['data']>

function FeatureRow({
  f,
  choices,
  setModel,
  reset,
}: {
  f: Console['features'][number]
  choices: { provider: string; model: string }[]
  setModel: ReturnType<typeof useSetAiModel>
  reset: ReturnType<typeof useResetAiModel>
}) {
  const { t, locale } = useI18n()
  const num = (n: number) => n.toLocaleString(locale)
  const value = `${f.provider}/${f.model}`
  return (
    <tr>
      <td className="sticky left-0 bg-card p-3 font-medium">{f.feature}</td>
      <td className="min-w-56 p-3">
        <NativeSelect
          aria-label={t('admin.ai.model_for', { feature: f.feature })}
          value={value}
          // a speech model is set in config.yaml: no text model can do its work
          disabled={setModel.isPending || f.feature.startsWith('voice_')}
          onChange={(e) => {
            const [provider, ...rest] = e.target.value.split('/')
            setModel.mutate({ feature: f.feature, provider, model: rest.join('/') })
          }}
        >
          {!choices.some((c) => `${c.provider}/${c.model}` === value) && (
            <NativeSelectOption value={value}>{value}</NativeSelectOption>
          )}
          {choices.map((c) => (
            <NativeSelectOption key={`${c.provider}/${c.model}`} value={`${c.provider}/${c.model}`}>
              {c.provider}/{c.model}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        {f.overridden && (
          <p className="mt-1 text-xs text-warning">
            {t('admin.ai.overridden', { default: f.default })}
          </p>
        )}
      </td>
      <td className="p-3 whitespace-nowrap text-muted-foreground">{f.prompt_version ?? '—'}</td>
      <td className="p-3 tabular-nums">{num(f.calls)}</td>
      <td className="p-3 tabular-nums">{num(f.errors)}</td>
      <td className="p-3 tabular-nums">{num(f.avg_latency_ms)}</td>
      <td className="p-3 tabular-nums">{num(f.p95_latency_ms)}</td>
      <td className="p-3 tabular-nums">{num(f.input_tokens + f.output_tokens)}</td>
      <td className="p-3 text-right">
        {f.overridden && (
          <Button
            size="sm"
            variant="outline"
            aria-label={t('admin.ai.reset_aria', { feature: f.feature })}
            disabled={reset.isPending}
            onClick={() => reset.mutate(f.feature)}
          >
            {t('admin.ai.reset')}
          </Button>
        )}
      </td>
    </tr>
  )
}

const COUNTS = ['up', 'down', 'wrong', 'too_long', 'missed', 'bad_source', 'other'] as const

/** Thumbs up and down on the chat's answers, by prompt version and model: numbers only. */
function Ratings() {
  const { t, locale } = useI18n()
  const { data, error } = useAnswerRatings()
  return (
    <Panel title={t('admin.ratings.title')}>
      <ErrorMessage error={error} />
      {data?.length === 0 && <p className="text-sm">{t('admin.ratings.none')}</p>}
      {!!data?.length && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr className="border-b">
                <th className="p-2 font-medium">{t('admin.ai.col.prompt')}</th>
                <th className="p-2 font-medium">{t('admin.ai.col.model')}</th>
                {COUNTS.map((c) => (
                  <th key={c} className="p-2 font-medium whitespace-nowrap">
                    {t(`admin.ratings.${c}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y">
              {data.map((r) => (
                <tr key={`${r.prompt_version}/${r.model}`}>
                  <td className="p-2">{r.prompt_version}</td>
                  <td className="p-2">{r.model}</td>
                  {COUNTS.map((c) => (
                    <td key={c} className="p-2 tabular-nums">
                      {r[c].toLocaleString(locale)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  )
}

function ChangesList({ changes }: { changes: Console['changes'] }) {
  const { t, locale } = useI18n()
  const name = (v: string | null) => v ?? t('admin.ai.default')
  return (
    <Panel title={t('admin.ai.changes')}>
      {changes.length === 0 ? (
        <EmptyState compact icon={History} title={t('admin.ai.no_changes')} />
      ) : (
        <ul className="divide-y text-sm">
          {changes.map((c) => (
            <li
              key={`${c.feature}-${c.at}`}
              className="flex flex-wrap justify-between gap-x-3 gap-y-1 py-2"
            >
              <span className="min-w-0 break-words">
                <span className="font-medium">{c.feature}</span>: {name(c.old_value)} →{' '}
                {name(c.new_value)}
              </span>
              <time
                dateTime={c.at}
                title={when(c.at, locale)}
                className="text-muted-foreground whitespace-nowrap"
              >
                {relTime(c.at, locale)}
              </time>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}
