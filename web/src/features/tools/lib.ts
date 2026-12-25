import type { LoaderFunctionArgs } from 'react-router'
import type { Level } from '@/components/agent/lib'
import type { components } from '@/lib/api/schema'
import type { ReasonCode } from '@/lib/reasons'

type S = components['schemas']

/** A tool's level, as the API computes it (contracts §2). */
export const toolLevel = (t: S['ToolOut']): Level => t.level as Level

export type Tone = 'ready' | 'setup' | 'down' | 'untried' | 'approve'
export type State = { tone: Tone; reason?: ReasonCode }

type Settings = S['SettingsOut']

/** A required setting without a value (the server's rule: empty text, list or unset secret). */
function missingSetting(settings: Settings | undefined) {
  return !!settings?.fields.some((f) => {
    if (!f.required) return false
    const v = settings.values[f.key]
    if (f.kind === 'secret') return !(v as { set?: boolean } | undefined)?.set
    return v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0)
  })
}

/** Does a tool have a required per-org setting? `ToolOut.settings` lists a flow step's fields:
 *  the typed inputs (never required) and then the tool's own settings. */
export const needsSettings = (t: S['ToolOut']) => t.settings.some((f) => f.required)

/** One state per registry tool: settings first, then its health over the last 24 h. */
export function toolState(
  health: S['ToolHealthOut'] | undefined,
  settings: Settings | undefined,
): State {
  if (missingSetting(settings) || health?.reason === 'not_configured')
    return { tone: 'setup', reason: 'not_configured' }
  if (health?.state === 'unavailable') return { tone: 'down', reason: 'upstream_down' }
  return { tone: health?.state === 'working' ? 'ready' : 'untried' }
}

/** One state per MCP tool: approval first, then its newest check. */
export function mcpState(tool: S['McpToolOut'], check: S['ToolCheckOut'] | undefined): State {
  if (!tool.approved) return { tone: 'approve' }
  if (!check) return { tone: 'untried' }
  return check.ok ? { tone: 'ready' } : { tone: 'down', reason: check.reason as ReasonCode }
}

/** The loader of the pages people come back to (Google, a service): takes `code` and `state` and removes them from the address
 *  bar before anything else runs (no error report or analytics may ever see them). */
export function takeAnswer({ request }: LoaderFunctionArgs) {
  window.history.replaceState(window.history.state, '', window.location.pathname)
  const q = new URL(request.url).searchParams
  const code = q.get('code')
  const state = q.get('state')
  return code && state ? { code, state, iss: q.get('iss') } : null
}
