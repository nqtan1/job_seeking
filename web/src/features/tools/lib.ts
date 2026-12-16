import type { LoaderFunctionArgs } from 'react-router'
import type { Level } from '@/components/agent/lib'
import type { components } from '@/lib/api/schema'
import type { ReasonCode } from '@/lib/reasons'

type S = components['schemas']

/** A tool's level from its effect (contracts §2). ponytail: the API does not say `untrusted`, so a
 *  research tool shows as 0 until `ToolOut` carries its level. */
export const toolLevel = (t: S['ToolOut']): Level =>
  t.effect === 'outside' ? 3 : t.effect === 'write' ? 2 : 0

export type Tone = 'ready' | 'setup' | 'down' | 'untried' | 'approve'
export type State = { tone: Tone; reason?: ReasonCode }

type Settings = S['SettingsOut']

/** A required setting without a value (the server's rule: empty text, list or unset secret). */
export function missingSetting(settings: Settings | undefined) {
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

/** The Google return page's loader: takes `code` and `state` and removes them from the address
 *  bar before anything else runs (no error report or analytics may ever see them). */
export function takeGoogleAnswer({ request }: LoaderFunctionArgs) {
  window.history.replaceState(window.history.state, '', window.location.pathname)
  const q = new URL(request.url).searchParams
  const code = q.get('code')
  const state = q.get('state')
  return code && state ? { code, state } : null
}
