/** Step-up re-authentication before a sensitive action (export, delete, radar consent, sign out
 *  everywhere). Asks only when the sign-in is older than the server's limit, so the server's
 *  `reauth_required` is the backstop and not the normal path. */
import { signInAgeSeconds } from '@/lib/auth'

type Opener = (done: (ok: boolean) => void) => void
let opener: Opener | undefined
export const registerReauthDialog = (fn: Opener | undefined) => {
  opener = fn
}

const SAFETY_S = 30 // a request must not cross the limit on its way to the server

export async function ensureRecentAuth(maxAgeSeconds: number): Promise<boolean> {
  if ((await signInAgeSeconds()) <= maxAgeSeconds - SAFETY_S) return true
  return new Promise((resolve) => (opener ? opener(resolve) : resolve(false)))
}

const isReauth = (e: unknown) => (e as { code?: string } | null)?.code === 'reauth_required'

async function askRecent(maxAgeSeconds: number) {
  if (!(await ensureRecentAuth(maxAgeSeconds))) throw { code: 'reauth_required' }
}

/** A call that needs a recent sign-in (level 4, permissions, resume): asks first when the sign-in
 *  looks old; if the server still answers `reauth_required` (its clock decides), asks for sure
 *  and retries once. Cancelling fails with `reauth_required`, shown as "sign in again". */
export async function withStepUp<T>(maxAgeSeconds: number, call: () => Promise<T>): Promise<T> {
  await askRecent(maxAgeSeconds)
  try {
    return await call()
  } catch (e) {
    if (!isReauth(e)) throw e
    await askRecent(0)
    return call()
  }
}
