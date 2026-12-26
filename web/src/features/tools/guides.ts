import type { ToolsKey } from './messages'

export type GuideId = 'google' | 'telegram' | 'email' | 'jobs' | 'shop'

/** A key the person types in the app (sealed on the server, used instead of the server's). */
export type OwnKey = { key: string; secret: boolean }

export type Guide = {
  /** What the person types here (server-setting names, as in the backend `Settings`). */
  own: OwnKey[]
  /** Plain steps, in order (messages `tools.guide.<id>.<n>`). */
  steps: ToolsKey[]
}

const steps = (id: GuideId, n: number) =>
  Array.from({ length: n }, (_, i) => `tools.guide.${id}.${i + 1}` as ToolsKey)

const text = (key: string): OwnKey => ({ key, secret: false })
const secret = (key: string): OwnKey => ({ key, secret: true })

export const GUIDES: Record<GuideId, Guide> = {
  google: {
    own: [text('google_oauth_client_id'), secret('google_oauth_client_secret')],
    steps: steps('google', 7),
  },
  // their own bot is their own channel (the platform's bot is the fallback)
  telegram: {
    own: [secret('telegram_bot_token'), text('telegram_bot_username')],
    steps: steps('telegram', 3),
  },
  email: {
    own: [secret('brevo_api_key'), text('email_sender_address')],
    steps: steps('email', 3),
  },
  jobs: {
    own: [text('france_travail_client_id'), secret('france_travail_client_secret')],
    steps: steps('jobs', 3),
  },
  shop: {
    own: [secret('serpapi_api_key'), secret('accesstrade_access_key')],
    steps: steps('shop', 3),
  },
}

/** The registry tools that depend on an outside account or key, and their guide. */
export function guideFor(toolId: string): GuideId | undefined {
  if (toolId.startsWith('calendar')) return 'google'
  if (toolId === 'send_email') return 'email'
  if (toolId === 'job_search') return 'jobs'
  if (toolId === 'product_search' || toolId === 'deals_search') return 'shop'
  if (toolId.startsWith('telegram')) return 'telegram'
  return undefined
}

export const GOOGLE_SCOPE = 'https://www.googleapis.com/auth/calendar.events'
/** Where Google sends the person back: the web page of the return (see `/connections/google`). */
export const googleRedirect = () => `${window.location.origin}/connections/google`
