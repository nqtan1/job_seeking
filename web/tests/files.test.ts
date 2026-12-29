import { QueryClient } from '@tanstack/react-query'
import { fileQuery, getFile } from '@/lib/files'

vi.mock('@/lib/auth', () => ({ getAuthHeaders: async () => ({ Authorization: 'Bearer t' }) }))
vi.mock('@/lib/app-check', () => ({
  getAppCheckHeaders: async () => ({ 'X-Firebase-AppCheck': 'a' }),
}))

const PATH = '/api/v1/documents/d1/content'
const answer = (type: string, init: ResponseInit = {}) => {
  const fetch = vi.fn(async () => new Response('x', { headers: { 'content-type': type }, ...init }))
  vi.stubGlobal('fetch', fetch)
  return fetch
}
const load = (path = PATH) => fileQuery(path).queryFn({})

test('a file is read with the sign-in, and its token never goes to another site', async () => {
  const fetch = answer('application/pdf')
  expect((await load()).type).toBe('application/pdf')
  expect(fetch).toHaveBeenCalledWith(
    PATH,
    expect.objectContaining({
      cache: 'no-store',
      headers: { Authorization: 'Bearer t', 'X-Firebase-AppCheck': 'a' },
    }),
  )
  await expect(load('https://storage.example/orgs/x')).rejects.toThrow()
  await expect(load('//evil.example/api/')).rejects.toThrow()
  expect(fetch).toHaveBeenCalledTimes(1)
})

test('a file that could run a script is only ever saved', async () => {
  for (const type of ['text/html; charset=utf-8', 'image/svg+xml', 'application/xhtml+xml', '']) {
    answer(type)
    expect((await load()).type).toBe('application/octet-stream')
  }
  answer('text/plain')
  expect((await load()).type).toBe('text/plain;charset=utf-8')
})

test('opening shows it in the tab of the click; a refusal closes that tab and is said', async () => {
  URL.createObjectURL = vi.fn(() => 'blob:mine')
  const tab = { opener: {}, closed: false, close: vi.fn(), location: { replace: vi.fn() } }
  vi.stubGlobal(
    'open',
    vi.fn(() => tab),
  )
  answer('application/pdf')
  await getFile(new QueryClient(), PATH, 'cv.pdf', true)
  expect(tab.location.replace).toHaveBeenCalledWith('blob:mine')
  expect(tab.opener).toBeNull()

  answer('application/problem+json', { status: 401 })
  await expect(getFile(new QueryClient(), PATH, 'cv.pdf', true)).rejects.toBeDefined()
  expect(tab.close).toHaveBeenCalledTimes(1)
})
