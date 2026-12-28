import { currentLang, type Key, type Vars } from '@/i18n'
import { toolText } from '@/lib/tools'

export type Step = {
  id: string
  label: string
  tool?: string
  status: 'running' | 'done' | 'error'
  // a flow's chat (ADR 0070): the agent asked, and why it was chosen
  agent?: string | null
  why?: string | null
}
/** What the provider counted for a whole reply; `output` includes the thinking. */
export type Usage = { input: number; output: number; thinking: number }
type Counted = { chars?: number; truncated?: boolean; title?: string | null }
export type Context = {
  job?: Counted | null
  profile?: Counted | null
  fit?: Counted | null
  saved_jobs?: number | null
  files?: { total?: number; seen?: number } | null
  history?: { kept?: number; dropped?: number } | null
}

type T = (key: Key, vars?: Vars) => string
const TOOLS = [
  'get_job',
  'get_profile',
  'get_fit_analysis',
  'web_research',
  'read_chat_file',
  'make_file',
] as const

const TEAM = {
  ask_agent: 'asked',
  answer_directly: 'direct',
  team_check: 'checking',
  run_this_flow: 'preparing',
} as const

/** A step of a flow's chat in the user's language, or null for any other step. */
const teamLabel = (tool: string | undefined, agent: string | null | undefined, t: T) =>
  tool && tool in TEAM
    ? t(`coach.team.${TEAM[tool as keyof typeof TEAM]}`, { name: agent ?? '' })
    : null

/** Any other step by the name its tool has everywhere, in the user's language. */
const toolLabel = (tool: string, t: T) =>
  (TOOLS as readonly string[]).includes(tool)
    ? t(`coach.tool.${tool}` as Key)
    : toolText(t, tool, 'name')

/** A live step arrives with the server's English label; the tool name picks the translation. */
export const stepLabel = (s: Step, t: T) =>
  teamLabel(s.tool, s.agent, t) ??
  (currentLang() !== 'en' && s.tool ? toolLabel(s.tool, t) : s.label)
export const stepsFromMeta = (
  meta:
    | { steps?: { tool: string; status: 'done' | 'error'; agent?: string | null }[] }
    | null
    | undefined,
  t: T,
): Step[] =>
  (meta?.steps ?? []).map((s, i) => ({
    id: String(i),
    tool: s.tool in TEAM ? s.tool : undefined,
    agent: s.agent,
    label: toolLabel(s.tool, t),
    status: s.status,
  }))

const NOTICES = [
  'web_unavailable',
  'web_failed',
  'line_lost',
  'step_limit',
  'turn_timeout',
  'tool_error',
  'check_failed',
  'file_not_shown',
  'sensitive_hidden',
  'blocked',
]

/** The text of a notice code from the server; an unknown code is shown as it is. */
export const noticeText = (code: string, t: T) =>
  NOTICES.includes(code) ? t(`coach.notice.${code}` as Key) : code

/** What was in the coach's context for a reply, one plain line each. */
export function contextLines(c: Context, t: T, locale: string): string[] {
  const n = (v: number | undefined) => (v ?? 0).toLocaleString(locale)
  const cut = (x: { truncated?: boolean }) => (x.truncated ? ` ${t('coach.ctx.shortened')}` : '')
  const lines: string[] = []
  if (c.job) {
    lines.push(
      (c.job.title
        ? t('coach.ctx.job_titled', { title: c.job.title, chars: n(c.job.chars) })
        : t('coach.ctx.job', { chars: n(c.job.chars) })) + cut(c.job),
    )
  }
  if (c.profile) lines.push(t('coach.ctx.profile', { chars: n(c.profile.chars) }) + cut(c.profile))
  if (c.fit) lines.push(t('coach.ctx.fit', { chars: n(c.fit.chars) }))
  if (c.saved_jobs != null) lines.push(t('coach.ctx.saved_jobs', { n: c.saved_jobs }))
  if (c.files?.total) lines.push(t('coach.ctx.files', { count: c.files.total }))
  if (c.history && (c.history.kept || c.history.dropped))
    lines.push(
      t('coach.ctx.history', { count: c.history.kept ?? 0 }) +
        (c.history.dropped ? `, ${t('coach.ctx.dropped', { n: c.history.dropped })}` : ''),
    )
  return lines
}
