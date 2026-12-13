import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { SignIn } from '@/features/auth/SignIn'
import { SignInMethods } from '@/features/auth/SignInMethods'
import { TwoStepCard } from '@/features/auth/TwoStep'
import { addPassword, getAuthHeaders, signUpWithEmail } from '@/lib/auth'

const fb = vi.hoisted(() => ({
  currentUser: { getIdToken: vi.fn().mockResolvedValue('tok') } as Record<string, unknown> | null,
  link: vi.fn(),
  reauthPopup: vi.fn(),
  reset: vi.fn(),
  createUser: vi.fn(),
  sendVerification: vi.fn(),
  signIn: vi.fn(),
  resolver: vi.fn(),
  generateSecret: vi.fn(),
  mf: {} as Record<string, unknown>,
}))

vi.mock('@/lib/stepup', () => ({ ensureRecentAuth: vi.fn().mockResolvedValue(true) }))

vi.mock('@/lib/firebase', () => ({
  auth: {
    get currentUser() {
      return fb.currentUser
    },
  },
}))
vi.mock('firebase/auth', () => ({
  GoogleAuthProvider: class {
    setCustomParameters() {}
  },
  EmailAuthProvider: { credential: (email: string, password: string) => ({ email, password }) },
  linkWithCredential: fb.link,
  linkWithPopup: vi.fn(),
  sendPasswordResetEmail: fb.reset,
  setPersistence: vi.fn().mockResolvedValue(undefined),
  browserLocalPersistence: {},
  browserSessionPersistence: {},
  reauthenticateWithCredential: vi.fn(),
  reauthenticateWithPopup: fb.reauthPopup,
  createUserWithEmailAndPassword: fb.createUser,
  sendEmailVerification: fb.sendVerification,
  signInWithEmailAndPassword: fb.signIn,
  signInWithPopup: vi.fn(),
  signOut: vi.fn(),
  onAuthStateChanged: vi.fn(),
  TotpMultiFactorGenerator: {
    FACTOR_ID: 'totp',
    assertionForSignIn: (uid: string, code: string) => ({ uid, code }),
    assertionForEnrollment: (secret: unknown, code: string) => ({ secret, code }),
    generateSecret: fb.generateSecret,
  },
  getMultiFactorResolver: fb.resolver,
  multiFactor: () => fb.mf,
}))

beforeEach(() => {
  vi.clearAllMocks()
  fb.currentUser = { getIdToken: vi.fn().mockResolvedValue('tok') }
})

test('auth header carries the current ID token, empty when signed out', async () => {
  expect(await getAuthHeaders()).toEqual({ Authorization: 'Bearer tok' })
  fb.currentUser = null
  expect(await getAuthHeaders()).toEqual({})
})

test('sign-up sends the verification email', async () => {
  fb.createUser.mockResolvedValue({ user: { uid: 'u' } })
  await signUpWithEmail('a@b.co', 'password1')
  expect(fb.sendVerification).toHaveBeenCalledWith({ uid: 'u' })
})

test('sign-in form validates input, then maps SDK errors to a safe message', async () => {
  const user = userEvent.setup()
  render(
    <MemoryRouter>
      <SignIn />
    </MemoryRouter>,
  )
  await user.type(screen.getByLabelText('Email'), 'nope')
  await user.type(screen.getByLabelText('Password'), 'short')
  await user.click(screen.getByRole('button', { name: 'Sign in' }))
  expect(await screen.findByText('Enter a valid email address.')).toBeInTheDocument()
  expect(fb.signIn).not.toHaveBeenCalled()

  await user.clear(screen.getByLabelText('Email'))
  await user.type(screen.getByLabelText('Email'), 'a@b.co')
  await user.clear(screen.getByLabelText('Password'))
  await user.type(screen.getByLabelText('Password'), 'password1')
  fb.signIn.mockRejectedValue({ code: 'auth/invalid-credential', message: 'raw sdk text' })
  await user.click(screen.getByRole('button', { name: 'Sign in' }))
  await waitFor(() => expect(screen.getByText('Wrong email or password.')).toBeInTheDocument())
  expect(screen.queryByText(/raw sdk text/)).not.toBeInTheDocument()
})

test('?mode=signup opens sign-up; a failed verification mail still succeeds; passwords match', async () => {
  fb.createUser.mockResolvedValue({ user: { uid: 'u' } })
  fb.sendVerification.mockRejectedValue(new Error('mail down'))
  await expect(signUpWithEmail('a@b.co', 'password12')).resolves.toBeDefined()

  const user = userEvent.setup()
  render(
    <MemoryRouter initialEntries={['/signin?mode=signup']}>
      <SignIn />
    </MemoryRouter>,
  ) // the public page's "Sign up free" opens the create-account form
  expect(screen.getByRole('heading', { name: 'Create your account' })).toBeInTheDocument()
  await user.type(screen.getByLabelText('Email'), '  Ada@B.co ')
  await user.type(screen.getByLabelText('Password'), 'password12')
  await user.type(screen.getByLabelText('Confirm password'), 'password22')
  await user.click(screen.getByRole('button', { name: 'Sign up' }))
  expect(await screen.findByText('The two passwords are not the same.')).toBeInTheDocument()
  expect(fb.createUser).toHaveBeenCalledTimes(1) // only the direct call above

  await user.clear(screen.getByLabelText('Confirm password'))
  await user.type(screen.getByLabelText('Confirm password'), 'password12')
  await user.click(screen.getByRole('button', { name: 'Sign up' }))
  await waitFor(() => expect(fb.createUser).toHaveBeenCalledTimes(2))
  expect(fb.createUser.mock.calls[1].slice(1)).toEqual(['ada@b.co', 'password12']) // trimmed, lower-case
})

test('an older short password can still sign in; a reset gives the same answer for any address', async () => {
  const user = userEvent.setup()
  render(
    <MemoryRouter>
      <SignIn />
    </MemoryRouter>,
  )
  await user.type(screen.getByLabelText('Email'), 'a@b.co')
  await user.type(screen.getByLabelText('Password'), 'abc123')
  fb.signIn.mockRejectedValue({ code: 'auth/invalid-credential' })
  await user.click(screen.getByRole('button', { name: 'Sign in' }))
  expect(await screen.findByText(/Signed up with Google/)).toBeInTheDocument() // the way in is named

  await user.click(screen.getByRole('button', { name: 'Forgot your password?' }))
  fb.reset.mockRejectedValue({ code: 'auth/user-not-found' }) // the emulator; production is silent
  await user.click(screen.getByRole('button', { name: 'Send the reset link' }))
  expect(await screen.findByText(/we sent a reset link/)).toBeInTheDocument()
  expect(fb.reset).toHaveBeenCalledWith(expect.anything(), 'a@b.co')
})

test('a Google account gets a password: a stale sign-in is renewed once, then it links', async () => {
  fb.currentUser = {
    getIdToken: vi.fn(),
    reload: vi.fn(),
    email: 'g@b.co',
    emailVerified: true,
    providerData: [{ providerId: 'google.com' }],
  }
  fb.link
    .mockRejectedValueOnce({ code: 'auth/requires-recent-login' })
    .mockResolvedValueOnce(undefined)
  await addPassword('password12')
  expect(fb.reauthPopup).toHaveBeenCalledTimes(1)
  expect(fb.link).toHaveBeenCalledTimes(2)

  const user = userEvent.setup()
  render(<SignInMethods />)
  await user.type(screen.getByLabelText('New password'), 'password12')
  await user.type(screen.getByLabelText('Confirm password'), 'different1')
  await user.click(screen.getByRole('button', { name: 'Add a password' }))
  expect(await screen.findByText('The two passwords are not the same.')).toBeInTheDocument()
})

test('a two-step account asks for the app code after the password; a wrong code says so', async () => {
  const resolveSignIn = vi
    .fn()
    .mockRejectedValueOnce({ code: 'auth/invalid-verification-code' })
    .mockResolvedValueOnce({})
  fb.resolver.mockReturnValue({ hints: [{ factorId: 'totp', uid: 'f1' }], resolveSignIn })
  fb.signIn.mockRejectedValue({ code: 'auth/multi-factor-auth-required' })
  const user = userEvent.setup()
  render(
    <MemoryRouter>
      <SignIn />
    </MemoryRouter>,
  )
  await user.type(screen.getByLabelText('Email'), 'a@b.co')
  await user.type(screen.getByLabelText('Password'), 'password12')
  await user.click(screen.getByRole('button', { name: 'Sign in' }))
  const code = await screen.findByLabelText('6-digit code')
  await user.type(code, '12a345') // digits only, six of them
  expect(screen.getByRole('button', { name: 'Verify' })).toBeDisabled()
  await user.type(code, '6')
  await user.click(screen.getByRole('button', { name: 'Verify' }))
  expect(await screen.findByText(/That code is not right/)).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Verify' }))
  await waitFor(() => expect(resolveSignIn).toHaveBeenLastCalledWith({ uid: 'f1', code: '123456' }))
})

test('two-step sign-in: set up with the key and a code, then turn off', async () => {
  const factors: { factorId: string }[] = []
  const enroll = vi.fn(async () => void factors.push({ factorId: 'totp' }))
  const unenroll = vi.fn(async () => {
    factors.pop()
    throw { code: 'auth/user-token-expired' } // removed, then Firebase ends this session: still "off"
  })
  fb.mf = { enrolledFactors: factors, getSession: async () => 'session', enroll, unenroll }
  fb.currentUser = { email: 'a@b.co', getIdToken: vi.fn() }
  const secret = { secretKey: 'KEY123', generateQrCodeUrl: () => 'otpauth://totp/x' }
  fb.generateSecret.mockResolvedValue(secret)
  const user = userEvent.setup()
  render(<TwoStepCard maxAgeSeconds={300} />)

  await user.click(screen.getByRole('button', { name: 'Set up two-step sign-in' }))
  expect(await screen.findByText('KEY123')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Open in my authenticator app' })).toHaveAttribute(
    'href',
    'otpauth://totp/x',
  )
  await user.type(screen.getByLabelText('6-digit code'), '123456')
  await user.click(screen.getByRole('button', { name: 'Turn on' }))
  expect(await screen.findByText(/Two-step sign-in is on/)).toBeInTheDocument()
  expect(enroll).toHaveBeenCalledWith({ secret, code: '123456' }, 'Authenticator app')

  await user.click(screen.getByRole('button', { name: 'Turn off two-step sign-in' }))
  await user.click(screen.getByRole('button', { name: 'Yes, turn it off' }))
  expect(await screen.findByText('Two-step sign-in is off.')).toBeInTheDocument()
  expect(unenroll).toHaveBeenCalledWith({ factorId: 'totp' })
})
