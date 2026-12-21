import createClient from 'openapi-fetch'
import { analyticsMiddleware } from '@/lib/analytics'
import { getAppCheckHeaders } from '@/lib/app-check'
import { forceToken, getAuthHeaders } from '@/lib/auth'
import { endSession } from '@/lib/session'
import type { paths } from './schema'

let refreshed = false // a 401 already made us fetch a new token; the next 401 ends the session

export const api = createClient<paths>({ baseUrl: window.location.origin })

// ID token + App Check token on every call. `X-Org-Id` is omitted: the backend defaults to the
// user's only org; add it here when an org switcher exists.
api.use({
  async onRequest({ request }) {
    const [auth, appCheck] = await Promise.all([getAuthHeaders(), getAppCheckHeaders()])
    const headers = { ...auth, ...appCheck }
    for (const [k, v] of Object.entries(headers)) request.headers.set(k, v)
    return request
  },
  // The sign-in is older than the absolute session lifetime: start over (a stale step-up,
  // `recent: true`, is handled before the action by `ensureRecentAuth`).
  async onResponse({ response }) {
    if (response.status === 401) {
      const body = await response
        .clone()
        .json()
        .catch(() => null)
      if (body?.code === 'reauth_required' && body.recent === false) endSession('reauth')
      else if (body?.code !== 'reauth_required') {
        if (refreshed)
          endSession('reauth') // a fresh token was refused too: the sign-in is over
        else refreshed = !!(await forceToken().catch(() => null))
      }
    } else if (response.ok) refreshed = false
    return response
  },
})

api.use(analyticsMiddleware)
