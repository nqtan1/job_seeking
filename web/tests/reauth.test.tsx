import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { SessionGuard } from '@/features/auth/SessionGuard'
import { ensureRecentAuth } from '@/lib/stepup'
import type * as AuthLib from '@/lib/auth'
import type * as FirebaseAuth from 'firebase/auth'

const fb = vi.hoisted(() => ({ reauth: vi.fn(), resolveSignIn: vi.fn() }))

vi.mock('@/features/settings/api', () => ({ useMe: () => ({ data: undefined }) }))
vi.mock('@/lib/firebase', () => ({ auth: { currentUser: { getIdToken: vi.fn() } } }))
vi.mock('@/lib/auth', async (load) => ({
  ...(await load<typeof AuthLib>()),
  reauthenticate: fb.reauth,
  usesPassword: () => true,
  signInAgeSeconds: async () => Infinity, // the dialog must open
}))
vi.mock('firebase/auth', async (load) => ({
  ...(await load<typeof FirebaseAuth>()),
  getMultiFactorResolver: () => ({
    hints: [{ factorId: 'totp', uid: 'f1' }],
    resolveSignIn: fb.resolveSignIn,
  }),
  TotpMultiFactorGenerator: {
    FACTOR_ID: 'totp',
    assertionForSignIn: (uid: string, code: string) => ({ uid, code }),
  },
}))

test('step-up on a two-step account: the password, then the app code, then the action runs', async () => {
  fb.reauth.mockRejectedValue({ code: 'auth/multi-factor-auth-required' })
  const user = userEvent.setup()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <SessionGuard />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  const confirmed = ensureRecentAuth(300)
  await user.type(await screen.findByLabelText('Password'), 'password12')
  await user.click(screen.getByRole('button', { name: 'Confirm' }))
  await user.type(await screen.findByLabelText('6-digit code'), '123456')
  await user.click(screen.getByRole('button', { name: 'Verify' }))
  expect(await confirmed).toBe(true)
  expect(fb.resolveSignIn).toHaveBeenCalledWith({ uid: 'f1', code: '123456' })
})
