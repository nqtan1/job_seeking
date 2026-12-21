import { currentLang, type Key, type Vars } from '@/i18n'

export type Step = {
  id: string
  label: string
  tool?: string
  status: 'running' | 'done' | 'error'
}
/** What the provider counted for a whole reply; `output` includes the thinking. */
export type Usage = { input: number; output: number; thinking: number }
type Counted = { chars?: number; truncated?: boolean; title?: string | null }
export type Context = {
  job?: Counted | null
  profile?: Counted | null
  fit?: Counted | null
  saved_jobs?: number | null
  history?: { kept?: number; dropped?: number } | null
}

type T = (key: Key, vars?: Vars) => string
const TOOLS = ['get_job', 'get_profile', 'get_fit_analysis', 'web_research'] as const

/** A live step arrives with the server's English label; the tool name picks the translation. */
export const stepLabel = (s: Step, t: T) =>
  currentLang() !== 'en' && s.tool && (TOOLS as readonly string[]).includes(s.tool)
    ? t(`coach.tool.${s.tool}` as Key)
    : s.label
export const stepsFromMeta = (
  meta: { steps?: { tool: string; status: 'done' | 'error' }[] } | null | undefined,
  t: T,
): Step[] =>
  (meta?.steps ?? []).map((s, i) => ({
    id: String(i),
    label: (TOOLS as readonly string[]).includes(s.tool)
      ? t(`coach.tool.${s.tool}` as Key)
      : s.tool,
    status: s.status,
  }))

const NOTICES = ['web_unavailable', 'step_limit', 'turn_timeout', 'tool_error']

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
  if (c.history && (c.history.kept || c.history.dropped))
    lines.push(
      t('coach.ctx.history', { count: c.history.kept ?? 0 }) +
        (c.history.dropped ? `, ${t('coach.ctx.dropped', { n: c.history.dropped })}` : ''),
    )
  return lines
}
