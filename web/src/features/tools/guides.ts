import type { ToolsKey } from './messages'

export type GuideId = 'google' | 'telegram' | 'email' | 'jobs'

export type Guide = {
  /** The server settings (env names, as in the backend `Settings`) the person's admin must set. */
  settings: string[]
  /** Plain steps, in order (messages `tools.guide.<id>.<n>`). */
  steps: ToolsKey[]
}

const steps = (id: GuideId, n: number) =>
  Array.from({ length: n }, (_, i) => `tools.guide.${id}.${i + 1}` as ToolsKey)

export const GUIDES: Record<GuideId, Guide> = {
  google: {
    settings: ['GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET', 'APP_BASE_URL'],
    steps: steps('google', 7),
  },
  telegram: {
    settings: ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_BOT_USERNAME'],
    steps: steps('telegram', 3),
  },
  email: { settings: ['EMAIL_BACKEND=brevo', 'BREVO_API_KEY'], steps: steps('email', 3) },
  jobs: {
    settings: ['FRANCE_TRAVAIL_CLIENT_ID', 'FRANCE_TRAVAIL_CLIENT_SECRET'],
    steps: steps('jobs', 3),
  },
}

/** The registry tools that depend on an outside account or key, and their guide. */
export function guideFor(toolId: string): GuideId | undefined {
  if (toolId.startsWith('calendar')) return 'google'
  if (toolId === 'send_email') return 'email'
  if (toolId === 'job_search') return 'jobs'
  if (toolId.startsWith('telegram')) return 'telegram'
  return undefined
}

export const GOOGLE_SCOPE = 'https://www.googleapis.com/auth/calendar.events'
/** Where Google sends the person back: the web page of the return (see `/connections/google`). */
export const googleRedirect = () => `${window.location.origin}/connections/google`
