import { LevelBadge } from '@/components/agent/LevelBadge'
import { ErrorMessage } from '@/components/ErrorMessage'
import { SpecForm } from '@/components/forms/SpecForm'
import { ListSkeleton } from '@/components/Skeleton'
import { Kicker } from '@/components/type/Kicker'
import { Rule } from '@/components/type/Rule'
import { useT } from '@/i18n'
import { type Tool, toolText, useToolsStatus } from '@/lib/tools'
import { useSaveToolSettings, useToolSettings } from './api'
import { guideFor } from './guides'
import { toolLevel, toolState } from './lib'
import { useToolsText } from './messages'
import { SetupGuideButton } from './SetupGuide'
import { ReasonLine, StateText } from './StateText'
import { TryTool } from './TryTool'

/** One tool: what it does, its level and state, and its settings form. */
export function ToolPanel({ tool }: { tool: Tool }) {
  const tt = useT()
  const t = useToolsText()
  const settings = useToolSettings(tool.id)
  const save = useSaveToolSettings(tool.id, settings.data?.fields ?? [])
  const health = useToolsStatus().data?.tools[tool.id]
  const state = toolState(health, settings.data)
  return (
    <article aria-labelledby="tool-title" className="space-y-3">
      <Kicker>{t('tools.title')}</Kicker>
      <h2 id="tool-title" className="t-display-m">
        {toolText(tt, tool.id, 'name')}
      </h2>
      <div className="flex flex-wrap items-center gap-3">
        <LevelBadge level={toolLevel(tool)} />
        <StateText state={state} />
      </div>
      <ReasonLine state={state} />
      {/* product_search works with no key and finds more shops with one: its guide is always there */}
      {(state.tone === 'setup' || tool.id === 'product_search') && guideFor(tool.id) && (
        <SetupGuideButton id={guideFor(tool.id)!} />
      )}
      {toolText(tt, tool.id, 'about') && <p className="t-body">{toolText(tt, tool.id, 'about')}</p>}
      <Rule kind="ink" />
      <Kicker>{t('tools.settings')}</Kicker>
      {settings.error ? (
        <ErrorMessage error={settings.error} />
      ) : !settings.data ? (
        <ListSkeleton rows={2} />
      ) : settings.data.fields.length === 0 ? (
        <p className="t-note">
          {t(tool.id === 'product_search' ? 'tools.optional_keys' : 'tools.no_settings')}
        </p>
      ) : (
        <SpecForm
          key={settings.dataUpdatedAt} // a saved answer starts a clean form
          id={`tool-${tool.id}`}
          fields={settings.data.fields}
          values={settings.data.values}
          pending={save.isPending}
          error={save.error}
          onSave={(v) => save.mutate(v)}
        />
      )}
      <Rule kind="ink" />
      <TryTool tool={tool} state={state} />
    </article>
  )
}
