/** How a person gets past a problem, by error code. A code not listed here gets the general advice. */
export type Fix =
  'wait' | 'tomorrow' | 'room' | 'connect' | 'sign_in' | 'cv' | 'input' | 'reload' | 'general'

const CODES: Record<Exclude<Fix, 'general'>, string[]> = {
  wait: ['rate_limited', 'too_many_streams', 'ai_unavailable', 'ai_timeout', 'ai_response_invalid', 'upstream_unavailable', 'tools_unavailable', 'search_unavailable', 'shops_unavailable', 'connection_lost', 'task_timeout', 'run_live', 'session_running', 'diary_unverified', 'diary_failed', 'diary_timeout', 'chat_busy'],
  tomorrow: ['quota_exceeded', 'daily_limit', 'cap_reached', 'documents_limit', 'plan_budget'],
  room: ['memory_full', 'chat_files_full', 'cv_review_limit', 'skills_limit'],
  connect: ['not_connected', 'secret_not_set', 'connector_unavailable'],
  sign_in: ['unauthorized', 'reauth_required'],
  cv: ['cv_required'],
  input: ['validation_failed', 'ai_blocked', 'skill_name_taken', 'calendar_invalid', 'shopping_input', 'scope_invalid', 'file_unsupported', 'file_too_large', 'file_unreadable', 'file_empty', 'file_scan_too_long'],
  reload: ['model_unavailable', 'conflict', 'not_found', 'event_gone', 'calendar_busy', 'action_decided', 'skill_stale', 'session_not_running', 'session_not_resumable'],
} // prettier-ignore

export function fixOf(error: unknown): Fix {
  const code = (error as { code?: string } | null)?.code
  const known = Object.entries(CODES).find(([, codes]) => !!code && codes.includes(code))
  return (known?.[0] as Fix | undefined) ?? 'general'
}
