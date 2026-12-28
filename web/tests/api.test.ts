import { api } from '@/lib/api/client'

const end = vi.hoisted(() => vi.fn())
vi.mock('@/lib/session', () => ({ endSession: end }))
vi.mock('@/lib/auth', () => ({
  getAuthHeaders: async () => ({ Authorization: 'Bearer tok' }),
  forceToken: async () => 'fresh',
}))
vi.mock('@/lib/app-check', () => ({
  getAppCheckHeaders: async () => ({ 'X-Firebase-AppCheck': 'ac' }),
}))

test('typed GET /api/v1/me carries the ID token and App Check headers', async () => {
  const fetchMock = vi.fn(async (_req: Request) => Response.json({ id: 'u1' }))
  const { data } = await api.GET('/api/v1/me', { fetch: fetchMock })
  const req = fetchMock.mock.calls[0][0]
  expect(new URL(req.url).pathname).toBe('/api/v1/me')
  expect(req.headers.get('authorization')).toBe('Bearer tok')
  expect(req.headers.get('x-firebase-appcheck')).toBe('ac')
  expect(data).toBeDefined()
})

describe('streamMessage', () => {
  const sse = (body: string, ok = true) =>
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(body, { status: ok ? 200 : 422 })),
    )

  test('reads token events until done', async () => {
    const { streamMessage } = await import('@/features/coach/api')
    sse(
      'event: token\ndata: {"text": "Hi "}\n\nevent: token\ndata: {"text": "you"}\n\nevent: done\ndata: {}\n\n',
    )
    const got: string[] = []
    await streamMessage('c', 'x', (name, d) => name === 'token' && got.push(String(d.text)))
    expect(got.join('')).toBe('Hi you')
  })

  test('an error event or a refusal throws a safe problem', async () => {
    const { streamMessage } = await import('@/features/coach/api')
    sse(
      'event: token\ndata: {"text": "a"}\n\nevent: error\ndata: {"code": "x", "detail": "Nope."}\n\n',
    )
    await expect(streamMessage('c', 'x', () => {})).rejects.toEqual({
      code: 'x',
      detail: 'Nope.',
      request_id: undefined,
    })
    sse('{"detail": "Upload your CV first."}', false)
    await expect(streamMessage('c', 'x', () => {})).rejects.toEqual({
      detail: 'Upload your CV first.',
    })
  })

  test('a line that goes silent is given up, and one that pings is not', async () => {
    const { streamMessage } = await import('@/features/coach/api')
    const { StreamCut } = await import('@/features/coach/lib')
    vi.useFakeTimers()
    try {
      let line!: ReadableStreamDefaultController<Uint8Array>
      const body = new ReadableStream<Uint8Array>({ start: (c) => void (line = c) })
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response(body)),
      )
      const ended = vi.fn()
      const reply = streamMessage('c', 'x', () => {}).catch(ended)
      for (let i = 0; i < 6; i++) {
        await vi.advanceTimersByTimeAsync(15_000)
        line.enqueue(new TextEncoder().encode(': ping\n\n'))
      }
      expect(ended).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(45_000)
      await reply
      expect(ended).toHaveBeenCalledWith(expect.any(StreamCut))
    } finally {
      vi.useRealTimers()
    }
  })

  test("the proxy's own timeout page is a cut line, not a refusal", async () => {
    const { streamMessage } = await import('@/features/coach/api')
    const { StreamCut } = await import('@/features/coach/lib')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<html>', { status: 504 })),
    )
    await expect(streamMessage('c', 'x', () => {})).rejects.toBeInstanceOf(StreamCut)
  })
})

test('a 401 refreshes the token once; a second 401 ends the session', async () => {
  const f = vi.fn(async () => Response.json({ code: 'unauthorized' }, { status: 401 }))
  await api.GET('/api/v1/me', { fetch: f })
  expect(end).not.toHaveBeenCalled()
  await api.GET('/api/v1/me', { fetch: f })
  expect(end).toHaveBeenCalledWith('reauth')
})
